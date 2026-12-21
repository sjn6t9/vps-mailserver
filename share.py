#!/usr/bin/env python3
"""Give one main mail account full access to other mailboxes (IMAP ACL),
then subscribe the shared folders in the main account so webmail shows them.
Passwords are asked on the terminal and never stored."""
import getpass, imaplib, ssl, sys, re

HOST = sys.argv[1] if len(sys.argv) > 1 else "201.18.199.223"
ctx = ssl.create_default_context(); ctx.check_hostname = False; ctx.verify_mode = ssl.CERT_NONE

def login(user):
    pw = getpass.getpass(f"  {user} এর পাসওয়ার্ড: ")
    m = imaplib.IMAP4_SSL(HOST, 993, ssl_context=ctx)
    try:
        m.login(user, pw)
    except imaplib.IMAP4.error:
        print(f"  [X] {user}: পাসওয়ার্ড ভুল বা লগইন হয়নি"); return None
    return m

def folders(m):
    typ, data = m.list()
    out = []
    for line in data or []:
        s = line.decode(errors="replace")
        mm = re.match(r'\((?P<f>[^)]*)\) (?P<d>"[^"]*"|NIL) (?P<n>.+)$', s)
        if not mm or "\\Noselect" in mm.group("f"): continue
        out.append(mm.group("n"))
    return out

main = input("মূল অ্যাকাউন্ট (Enter চাপলে hello@sjn.bd): ").strip() or "hello@sjn.bd"
others = input("শেয়ার করার অ্যাকাউন্ট (Enter = info@mamandmam.bd info@aho.bd info@alhaqqint.com): ").split() \
    or ["info@mamandmam.bd", "info@aho.bd", "info@alhaqqint.com"]

for u in others:
    print(f"\n== {u} → {main}")
    m = login(u)
    if not m: continue
    n = 0
    for f in folders(m):
        typ, resp = m._simple_command("SETACL", f, main, "lrswipkxtea")
        if typ == "OK": n += 1
        else: print(f"  [!] {f}: {resp}")
    print(f"  [OK] {n} টা ফোল্ডার শেয়ার হয়েছে"); m.logout()

print(f"\n== {main}: শেয়ার করা ফোল্ডার সাবস্ক্রাইব")
m = login(main)
if m:
    n = 0
    for f in folders(m):
        if any(o.split("@")[0] in f and o.split("@")[1] in f for o in others) or "Shared" in f or "Other" in f:
            if m.subscribe(f)[0] == "OK": n += 1
    print(f"  [OK] {n} টা শেয়ার করা ফোল্ডার webmail এ দেখাবে"); m.logout()
