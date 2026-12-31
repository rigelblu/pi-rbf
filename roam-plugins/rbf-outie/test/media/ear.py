"""Prints each .local name that this Mac asks for: ear.py <what the name holds>."""
import socket, struct, sys, re
s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1); s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEPORT, 1)
s.bind(("", 5353))
s.setsockopt(socket.IPPROTO_IP, socket.IP_ADD_MEMBERSHIP, struct.pack("4sl", socket.inet_aton("224.0.0.251"), socket.INADDR_ANY))
print("listening", flush=True)
while True:
    m = s.recvfrom(9000)[0]
    for name in re.findall(rb"[A-Za-z0-9-]*" + sys.argv[1].encode() + rb"[A-Za-z0-9-]*", m): print(name.decode(), flush=True)
