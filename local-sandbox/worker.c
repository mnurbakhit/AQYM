#define _GNU_SOURCE
#include "quickjs.h"
#include <seccomp.h>
#include <sys/resource.h>
#include <sys/prctl.h>
#include <sys/mman.h>
#include <sys/socket.h>
#include <sys/syscall.h>
#include <unistd.h>
#include <fcntl.h>
#include <errno.h>
#include <signal.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#define MAX (1024*1024)
#define CODE_MAX 32768
static long long deadline;
static long long ms(void) {
    struct timespec t;
    if (clock_gettime(CLOCK_MONOTONIC,&t)) _exit(2);
    return (long long)t.tv_sec*1000+t.tv_nsec/1000000;
}
static int interrupt(JSRuntime *rt,void *opaque) { (void)rt;(void)opaque;return ms()>deadline; }
static void limit(int n,rlim_t value) {
    struct rlimit r={value,value};
    if(setrlimit(n,&r)) _exit(2);
}
static void allow(scmp_filter_ctx f,int call) {
    if(seccomp_rule_add(f,SCMP_ACT_ALLOW,call,0)<0) _exit(2);
}
static void isolate(void) {
    if(getuid()==0 || geteuid()==0) _exit(2);
    limit(RLIMIT_AS,96*1024*1024);
    limit(RLIMIT_CPU,2);
    limit(RLIMIT_CORE,0);
    limit(RLIMIT_FSIZE,MAX+4096);
    limit(RLIMIT_NOFILE,3);
    if(prctl(PR_SET_NO_NEW_PRIVS,1,0,0,0)) _exit(2);
    alarm(4);
    scmp_filter_ctx f=seccomp_init(SCMP_ACT_ERRNO(EPERM));
    if(!f) _exit(2);
    if(seccomp_rule_add(f,SCMP_ACT_ALLOW,SCMP_SYS(read),1,SCMP_A0(SCMP_CMP_EQ,0))<0 ||
       seccomp_rule_add(f,SCMP_ACT_ALLOW,SCMP_SYS(write),1,SCMP_A0(SCMP_CMP_EQ,1))<0 ||
       seccomp_rule_add(f,SCMP_ACT_ALLOW,SCMP_SYS(write),1,SCMP_A0(SCMP_CMP_EQ,2))<0 ||
       seccomp_rule_add(f,SCMP_ACT_ALLOW,SCMP_SYS(mmap),2,SCMP_A2(SCMP_CMP_MASKED_EQ,PROT_EXEC,0),SCMP_A3(SCMP_CMP_MASKED_EQ,MAP_ANONYMOUS,MAP_ANONYMOUS))<0 ||
       seccomp_rule_add(f,SCMP_ACT_ALLOW,SCMP_SYS(mprotect),1,SCMP_A2(SCMP_CMP_MASKED_EQ,PROT_EXEC,0))<0) _exit(2);
    int calls[]={SCMP_SYS(brk),SCMP_SYS(munmap),SCMP_SYS(mremap),SCMP_SYS(madvise),
       SCMP_SYS(clock_gettime),SCMP_SYS(gettimeofday),SCMP_SYS(getrandom),SCMP_SYS(futex),
       SCMP_SYS(getpid),SCMP_SYS(gettid),SCMP_SYS(rt_sigreturn),SCMP_SYS(rt_sigprocmask),
       SCMP_SYS(exit),SCMP_SYS(exit_group),SCMP_SYS(close),SCMP_SYS(fstat)};
    for(size_t i=0;i<sizeof(calls)/sizeof(*calls);i++)allow(f,calls[i]);
    if(seccomp_load(f)<0) _exit(2);
    // No filesystem open, sockets, fork/clone, exec, ptrace or process signalling.
}
static void emit(const char *p,size_t n) {
    while(n){ssize_t r=write(1,p,n);if(r<=0)_exit(1);p+=r;n-=(size_t)r;}
}
int main(int argc,char **argv) {
    int probe=argc==2&&!strcmp(argv[1],"--probe");
    isolate();
    if(probe){
        errno=0;if(syscall(SYS_openat,AT_FDCWD,"/etc/passwd",O_RDONLY,0)!=-1||errno!=EPERM)_exit(2);
        errno=0;if(socket(AF_INET,SOCK_STREAM,0)!=-1||errno!=EPERM)_exit(2);
        errno=0;if(socket(AF_UNIX,SOCK_STREAM,0)!=-1||errno!=EPERM)_exit(2);
        errno=0;if(syscall(SYS_clone,SIGCHLD,0,0,0,0)!=-1||errno!=EPERM)_exit(2);
        errno=0;if(syscall(SYS_execve,"/bin/true",NULL,NULL)!=-1||errno!=EPERM)_exit(2);
        errno=0;if(mmap(NULL,128*1024*1024,PROT_READ|PROT_WRITE,MAP_PRIVATE|MAP_ANONYMOUS,-1,0)!=MAP_FAILED||errno!=ENOMEM)_exit(2);
        emit("PASS\n",5);_exit(0);
    }
    char *input=malloc(MAX+1);if(!input)_exit(1);
    size_t n=0;
    while(n<=MAX){ssize_t r=read(0,input+n,MAX+1-n);if(r<0)_exit(1);if(!r)break;n+=(size_t)r;if(n>MAX)_exit(1);}
    input[n]=0;deadline=ms()+1800;
    JSRuntime *rt=JS_NewRuntime();if(!rt)_exit(1);
    JS_SetMemoryLimit(rt,32*1024*1024);JS_SetMaxStackSize(rt,512*1024);JS_SetInterruptHandler(rt,interrupt,NULL);
    JSContext *ctx=JS_NewContext(rt);if(!ctx)_exit(1);
    // No quickjs-libc initialization, std/os imports or host module loader.
    JSValue obj=JS_ParseJSON(ctx,input,n,"input.json");free(input);
    if(JS_IsException(obj)||!JS_IsObject(obj))_exit(1);
    JSValue code=JS_GetPropertyStr(ctx,obj,"code"),items=JS_GetPropertyStr(ctx,obj,"items");
    if(!JS_IsString(code)||JS_IsArray(ctx,items)!=1)_exit(1);
    size_t len=0;const char *src=JS_ToCStringLen(ctx,&len,code);
    if(!src||len>CODE_MAX||memchr(src,0,len))_exit(1);
    const char *prefix="(function(items){\"use strict\";const $input={all:()=>items,first:()=>items[0],item:items[0]};const $now=new Date().toISOString();\n";
    const char *suffix="\n})";
    size_t total=strlen(prefix)+len+strlen(suffix);
    char *source=malloc(total+1);if(!source)_exit(1);
    memcpy(source,prefix,strlen(prefix));memcpy(source+strlen(prefix),src,len);memcpy(source+strlen(prefix)+len,suffix,strlen(suffix)+1);
    JS_FreeCString(ctx,src);
    JSValue fun=JS_Eval(ctx,source,total,"workflow.js",JS_EVAL_TYPE_GLOBAL);free(source);
    if(JS_IsException(fun)||!JS_IsFunction(ctx,fun))_exit(1);
    JSValue result=JS_Call(ctx,fun,JS_UNDEFINED,1,&items);
    if(JS_IsException(result)||JS_IsArray(ctx,result)!=1)_exit(1);
    JSValue json=JS_JSONStringify(ctx,result,JS_UNDEFINED,JS_UNDEFINED);
    if(!JS_IsString(json)||JS_IsException(json))_exit(1);
    size_t outlen=0;const char *out=JS_ToCStringLen(ctx,&outlen,json);
    if(!out||outlen>MAX-16)_exit(1);
    emit("{\"items\":",9);emit(out,outlen);emit("}",1);
    _exit(0);
}
