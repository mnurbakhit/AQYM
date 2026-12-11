import importlib.util
import pathlib
import unittest

spec = importlib.util.spec_from_file_location("broker", pathlib.Path(__file__).resolve().parents[1] / "local-sandbox" / "broker.py")
broker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(broker)

V4 = "Iface Destination Gateway Flags RefCnt Use Metric Mask MTU Window IRTT\n"
V6 = ("0"*32 + " 00 " + "0"*32 + " 00 " + "0"*32 + " ffffffff 00000001 00000000 00200200 lo\n" +
      "0"*31 + "1 80 " + "0"*32 + " 00 " + "0"*32 + " 00000000 00000002 00000000 80200001 lo\n")

class NetworkGate(unittest.TestCase):
    def test_target_host_fallback_tunnels(self):
        names = {"lo"} | broker.FALLBACK_TUNNELS
        flags = {name: {0x80} for name in names}
        flags["lo"] = {0x10049}
        broker.validate_network(names, flags, {"lo":["127.0.0.1","::1"]}, V4, V6)
        broker.validate_network({"lo"}, {"lo":{0x49}}, {"lo":["127.0.0.1"]}, V4, "")
        for bit in (1, 0x40, 0x10000):
            for name in broker.FALLBACK_TUNNELS:
                bad = dict(flags); bad[name] = {bit}
                with self.assertRaises(RuntimeError):
                    broker.validate_network(names,bad,{},V4,V6)
        for address in ("192.0.2.1","fe80::1","127.0.0.2"):
            with self.assertRaises(RuntimeError):
                broker.validate_network(names,flags,{"gre0":[address]},V4,V6)

    def test_fail_closed(self):
        for n,f,a,v4,v6 in [
            ({"lo","eth0"},{"lo":{8},"eth0":{0}}, {},V4,V6),
            ({"lo","gre0"},{"lo":{8}}, {},V4,V6),
            ({"lo"},{"lo":{1}}, {},V4,V6),
            ({"lo"},{"lo":{8}}, {"lo":["192.0.2.1"]},V4,V6),
            ({"lo","gre0"},{"lo":{8},"gre0":{0}}, {},V4+"gre0 00000000 01000000 0003 0 0 0 00000000 0 0 0\n",V6),
            ({"lo","gre0"},{"lo":{8},"gre0":{0}}, {},V4,V6.replace("lo\n","gre0\n")),
            ({"lo"},{"lo":{8}}, {},V4,V6.replace("00200200","00000001")),
            ({"lo"},{"lo":{8}}, {},"",V6),
        ]:
            with self.assertRaises(RuntimeError):
                broker.validate_network(n,f,a,v4,v6)

if __name__ == "__main__":
    unittest.main()
