"""Single-job Unix socket broker. No app, DB or provider credentials."""
import signal
import ctypes, hmac, http.server, ipaddress, json, os, pathlib, resource, socket, socketserver, subprocess, tempfile
MAX = 1024 * 1024
SOCK = "/socket/runner.sock"
TOKEN = os.environ.get("A2U_LOCAL_SANDBOX_TOKEN", "")
WORKER = "/runner/worker"

def cgroup_file(controller, filename):
    groups = {}
    for line in pathlib.Path("/proc/self/cgroup").read_text().splitlines():
        _, names, path = line.split(":", 2)
        for name in names.split(","):
            groups[name] = path
    for line in pathlib.Path("/proc/self/mountinfo").read_text().splitlines():
        before, after = line.split(" - ", 1)
        parts, fs = before.split(), after.split()
        if fs[0] == "cgroup2" and "" in groups:
            path = groups[""]
        elif fs[0] == "cgroup" and controller in fs[2].split(",") and controller in groups:
            path = groups[controller]
        else:
            continue
        root, mount = parts[3], parts[4]
        if root != "/" and path != root and not path.startswith(root + "/"): continue
        relative = path[len(root):].lstrip("/") if root != "/" else path.lstrip("/")
        p = pathlib.Path(mount) / relative / filename
        if p.is_file(): return p.read_text().strip()
    raise RuntimeError("missing effective cgroup controller: " + controller)

def execute(payload):
    raw = json.dumps(payload, separators=(",", ":"), ensure_ascii=False).encode()
    if len(raw) > MAX: raise ValueError("input too large")
    with tempfile.TemporaryFile(dir="/tmp") as out:
        subprocess.run([WORKER], input=raw, stdout=out, stderr=subprocess.DEVNULL,
                       env={"TZ":"UTC0"}, timeout=4, check=True, close_fds=True)
        out.seek(0)
        result = json.loads(out.read(MAX + 1))
    if not isinstance(result, dict) or not isinstance(result.get("items"), list):
        raise ValueError("invalid output")
    return result

# Linux can instantiate fallback tunnel devices in every new network namespace.
# Accept only the known inactive, unaddressed, unrouted defaults; fail closed on
# unknown links, configured tunnels, missing observations or non-loopback routes.
FALLBACK_TUNNELS = frozenset(("tunl0", "gre0", "gretap0", "erspan0", "ip_vti0",
                             "ip6_vti0", "sit0", "ip6tnl0", "ip6gre0"))
IFF_UP, IFF_LOOPBACK, IFF_RUNNING, IFF_LOWER_UP = 1, 8, 0x40, 0x10000

class Ifaddrs(ctypes.Structure):
    pass

Ifaddrs._fields_ = [
    ("next", ctypes.POINTER(Ifaddrs)), ("name", ctypes.c_char_p),
    ("flags", ctypes.c_uint), ("addr", ctypes.c_void_p),
    ("netmask", ctypes.c_void_p), ("ifu", ctypes.c_void_p), ("data", ctypes.c_void_p)
]

def network_observation():
    # getifaddrs reports all IPv4/IPv6 addresses, including secondary addresses.
    # Use the namespace's actual interfaces, not /sys/class/net mount contents.
    names = {name for _, name in socket.if_nameindex()}
    libc = ctypes.CDLL(None, use_errno=True)
    libc.getifaddrs.argtypes = [ctypes.POINTER(ctypes.POINTER(Ifaddrs))]
    libc.getifaddrs.restype = ctypes.c_int
    libc.freeifaddrs.argtypes = [ctypes.POINTER(Ifaddrs)]
    libc.freeifaddrs.restype = None
    head = ctypes.POINTER(Ifaddrs)()
    if libc.getifaddrs(ctypes.byref(head)) != 0:
        raise OSError(ctypes.get_errno(), "getifaddrs failed")
    flags, addresses = {}, {}
    try:
        p = head
        while p:
            row = p.contents
            name = row.name.decode("ascii")
            flags.setdefault(name, set()).add(row.flags)
            if row.addr:
                family = ctypes.c_ushort.from_address(row.addr).value
                if family == socket.AF_INET:
                    addresses.setdefault(name, []).append(str(ipaddress.IPv4Address(ctypes.string_at(row.addr + 4, 4))))
                elif family == socket.AF_INET6:
                    addresses.setdefault(name, []).append(str(ipaddress.IPv6Address(ctypes.string_at(row.addr + 8, 16))))
            p = row.next
    finally:
        libc.freeifaddrs(head)
    return names, flags, addresses

def validate_network(names, flags, addresses, ipv4_routes, ipv6_routes):
    def reject(reason):
        raise RuntimeError("network-none required: " + reason)
    if "lo" not in names or not names <= FALLBACK_TUNNELS | {"lo"}:
        reject("unexpected interface")
    if set(flags) != names or not set(addresses) <= names or any(not v for v in flags.values()):
        reject("incomplete interface observations")
    for name in names:
        if name == "lo":
            if any(not (f & IFF_LOOPBACK) for f in flags[name]):
                reject("invalid loopback")
            if any(not ipaddress.ip_address(a).is_loopback for a in addresses.get(name, [])):
                reject("non-loopback address")
        elif any(f & (IFF_UP | IFF_RUNNING | IFF_LOWER_UP) for f in flags[name]) or addresses.get(name):
            reject("active or addressed fallback tunnel: " + name)
    rows = ipv4_routes.splitlines()
    if not rows or rows[0].split()[:3] != ["Iface", "Destination", "Gateway"]:
        reject("unreadable IPv4 routes")
    for line in rows[1:]:
        row = line.split()
        if len(row) != 11 or row[0] != "lo" or row[2] != "00000000" or row[1] == "00000000":
            reject("unexpected IPv4 route")
    for line in ipv6_routes.splitlines():
        row = line.split()
        if len(row) != 10 or row[-1] != "lo" or row[4] != "0"*32:
            reject("unexpected IPv6 route")
        # Kernel unreachable default on lo is not an egress route.
        if row[0] == "0"*32 and row[1] == "00" and not (int(row[8], 16) & 0x200):
            reject("usable IPv6 default route")

def check_network():
    names, flags, addresses = network_observation()
    validate_network(names, flags, addresses, pathlib.Path("/proc/net/route").read_text(),
                     pathlib.Path("/proc/net/ipv6_route").read_text())
    print("Network isolation: loopback and inactive fallback tunnels only", flush=True)

def check_isolation():
    if os.getuid() == 0 or len(TOKEN) < 32: raise RuntimeError("non-root and dedicated token required")
    if os.getpid()!=1: raise RuntimeError("private PID namespace with broker as PID 1 required")
    status = dict(line.split(":", 1) for line in pathlib.Path("/proc/self/status").read_text().splitlines() if ":" in line)
    if int(status["CapEff"].strip(), 16) or status["NoNewPrivs"].strip() != "1" or status["Seccomp"].strip() != "2":
        raise RuntimeError("capabilities, no-new-privileges or seccomp gate")
    check_network()
    if not os.statvfs("/").f_flag & os.ST_RDONLY: raise RuntimeError("read-only root filesystem required")
    # Docker does not accept --ulimit as on all versions. Set irreversible hard
    # limits here, before accepting requests. Never raise a pre-existing limit.
    old_as=resource.getrlimit(resource.RLIMIT_AS)[1]
    bounded_as=min(old_as,128*1024*1024) if old_as>=0 else 128*1024*1024
    resource.setrlimit(resource.RLIMIT_AS,(bounded_as,bounded_as))
    resource.setrlimit(resource.RLIMIT_CORE,(0,0))
    if not 0 < resource.getrlimit(resource.RLIMIT_AS)[1] <= 128 * 1024 * 1024: raise RuntimeError("hard address-space limit required")
    if resource.getrlimit(resource.RLIMIT_CORE)[1] != 0: raise RuntimeError("core dumps disabled required")
    try: q,p=map(int,cgroup_file("cpu","cpu.max").split())
    except (ValueError,RuntimeError):
        q=int(cgroup_file("cpu","cpu.cfs_quota_us"));p=int(cgroup_file("cpu","cpu.cfs_period_us"))
    pids=int(cgroup_file("pids","pids.max"))
    if not 0 < q <= p or not 0 < pids <= 16: raise RuntimeError("bounded CPU and PID controllers required")
    probe=subprocess.run([WORKER,"--probe"],env={"TZ":"UTC0"},stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,timeout=5,check=True)
    if probe.stdout!=b"PASS\n":raise RuntimeError("worker kernel isolation probe failed")
    if execute({"code":"return items.map(i=>({json:{n:i.json.n*3}}));","items":[{"json":{"n":2}}]})!={"items":[{"json":{"n":6}}]}:
        raise RuntimeError("worker transform probe failed")

class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version="HTTP/1.0"
    def setup(self):
        super().setup()
        self.connection.settimeout(2)
    def log_message(self,*args):pass
    def send_json(self,status,body):
        raw=json.dumps(body,separators=(",",":")).encode()
        if len(raw)>MAX+4096:status,raw=422,b'{"error":"Output too large"}'
        self.send_response(status);self.send_header("Content-Type","application/json")
        self.send_header("Cache-Control","no-store");self.send_header("Content-Length",str(len(raw)))
        self.end_headers();self.wfile.write(raw)
    def authorized(self):
        return hmac.compare_digest(self.headers.get("Authorization","").encode(),("Bearer "+TOKEN).encode())
    def do_GET(self):
        if not self.authorized():return self.send_json(401,{"error":"Unauthorized"})
        if self.path!="/health":return self.send_json(404,{"error":"Not found"})
        self.send_json(200,{"ok":True,"mode":"local-seccomp-v1","maxActive":1})
    def do_POST(self):
        if not self.authorized():return self.send_json(401,{"error":"Unauthorized"})
        if self.path!="/execute":return self.send_json(404,{"error":"Not found"})
        try:
            if self.headers.get("Transfer-Encoding") or len(self.headers.get_all("Content-Length",[]))!=1:raise ValueError("invalid length")
            n=int(self.headers["Content-Length"])
            if not 0<n<=MAX or self.headers.get("Content-Type","").split(";")[0]!="application/json":raise ValueError("invalid input")
            payload=json.loads(self.rfile.read(n))
            if not isinstance(payload,dict) or not isinstance(payload.get("code"),str) or len(payload["code"].encode())>32768 or not isinstance(payload.get("items"),list):raise ValueError("invalid input")
        except Exception:return self.send_json(400,{"error":"Invalid request"})
        try:result=execute({"code":payload["code"],"items":payload["items"]})
        except Exception:return self.send_json(422,{"error":"Sandbox execution rejected or exceeded limits"})
        self.send_json(200,result)
class Server(socketserver.UnixStreamServer):
    request_queue_size=4
    def handle_error(self,*args):pass
if __name__=="__main__":
    check_isolation();os.umask(0o077)
    if os.path.lexists(SOCK):
        if not pathlib.Path(SOCK).is_socket():raise RuntimeError("unexpected socket path")
        os.unlink(SOCK)
    with Server(SOCK,Handler) as server:
        os.chmod(SOCK,0o600)
        print("A2U local seccomp sandbox preflight passed",flush=True)
        stopping = False
        def request_stop(signum, frame):
            global stopping
            stopping = True
        signal.signal(signal.SIGTERM, request_stop)
        signal.signal(signal.SIGINT, request_stop)
        server.timeout = 0.25
        try:
            while not stopping:
                server.handle_request()
        finally:
            if pathlib.Path(SOCK).is_socket():
                os.unlink(SOCK)
