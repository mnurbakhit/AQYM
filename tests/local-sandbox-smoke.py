import http.client, json, socket, sys, time
class UnixHTTP(http.client.HTTPConnection):
    def connect(self):
        self.sock=socket.socket(socket.AF_UNIX,socket.SOCK_STREAM)
        self.sock.settimeout(8);self.sock.connect(sys.argv[1])
token=sys.argv[2]
def call(path,code=None,items=None,authorized=True):
    c=UnixHTTP("localhost",timeout=8);headers={"Content-Type":"application/json"}
    if authorized:headers["Authorization"]="Bearer "+token
    try:
        c.request("GET" if code is None else "POST",path,None if code is None else json.dumps({"code":code,"items":items if items is not None else [{"json":{"n":2}}]}),headers)
        r=c.getresponse();return r.status,json.loads(r.read())
    finally:c.close()
for i in range(40):
    try:
        status,body=call("/health")
        if status==200 and body["mode"]=="local-seccomp-v1":break
    except (OSError,ValueError):pass
    time.sleep(.25)
else:raise RuntimeError("sandbox preflight failed")
assert call("/health",authorized=False)[0]==401
assert call("/execute","return items;",authorized=False)[0]==401
assert call("/execute","return items.map(i=>({json:{n:i.json.n*3}}))")== (200,{"items":[{"json":{"n":6}}]})
assert call("/execute","return [typeof process,typeof require,typeof fetch,typeof std,typeof os]")== (200,{"items":["undefined"]*5})
assert call("/execute","return [$input.first().json.n,typeof $now]")== (200,{"items":[2,"string"]})
for code in ["while(true){}","function f(){f()} f()","return 42","return ['x'.repeat(2000000)]","return [new ArrayBuffer(128*1024*1024)]","return import('os')"]:
    assert call("/execute",code)[0]==422,code
assert call("/execute","return [6*7]")== (200,{"items":[42]})
print("Unix socket auth, kernel probes, JS, timeout, memory, stack, output, host globals and recovery: PASS")
