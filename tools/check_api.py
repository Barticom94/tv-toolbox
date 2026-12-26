"""Fails when the compiled app calls an Android API newer than its min SDK, except the calls listed in GUARDED.
Usage: check_api.py <javap> <api-versions.xml> <classes dir> <min sdk>"""
import pathlib, re, subprocess, sys
import xml.etree.ElementTree as ET

# Newer calls that sit behind an SDK_INT check in the source. Add one only with its check.
GUARDED = {
    "android/content/pm/PackageManager.canRequestPackageInstalls",
    "android/content/pm/PackageManager.getInstallSourceInfo",
    "android/content/pm/InstallSourceInfo", "android/content/pm/InstallSourceInfo.getPackageSource",
    "android/content/pm/PackageInfo.getLongVersionCode", "android/content/pm/PackageInfo.signingInfo",
    "android/content/pm/SigningInfo", "android/content/pm/SigningInfo.getApkContentsSigners",
    "android/net/LinkProperties.isPrivateDnsActive", "android/net/LinkProperties.getPrivateDnsServerName",
    "android/content/pm/PackageInstaller$SessionParams.setRequireUserAction",
}
# Rewritten by d8, so never on the TV.
D8 = ("java/lang/invoke/",)

javap, xml, classes, floor = sys.argv[1], sys.argv[2], pathlib.Path(sys.argv[3]), int(sys.argv[4])
api = {c.get("name"): c for c in ET.parse(xml).getroot().iter("class")}


def since(cls, member):
    """API level of a class or member, looked up through its supertypes; None when it isn't Android's."""
    c = api.get(cls)
    if c is None:
        return None
    own = int(c.get("since", 1))
    if member is None:
        return own
    for m in c:
        if m.tag in ("method", "field") and m.get("name") == member:
            return max(own, int(m.get("since", own)))
    ups = [s for p in c if p.tag in ("extends", "implements") if (s := since(p.get("name"), member)) is not None]
    return max(own, min(ups)) if ups else None


files = [str(p) for p in classes.rglob("*.class")]
out = subprocess.run([javap, "-v", "-p", *files], capture_output=True, text=True, check=True).stdout
supers = dict(re.findall(r"^  this_class: #\d+\s+// (\S+)\n  super_class: #\d+\s+// (\S+)", out, re.M))
refs = {(c.strip('"'), None) for c in re.findall(r"= Class\s+#\d+\s+// (\S+)", out)}
for cls, name, desc in re.findall(r"= (?:Interface)?(?:Method|Field)ref\s+\S+\s+// ([^\s.]+)\.([^\s:]+):(\S+)", out):
    name = name.strip('"')
    while cls in supers:                      # inherited through one of our own classes
        cls = supers[cls]
    refs.add((cls, name + (desc if desc.startswith("(") else "")))
assert len(refs) > 200, "javap output not understood"

bad = []
for cls, member in refs:
    level = since(cls, member)
    name = cls + ("." + member.split("(")[0] if member else "")
    if level and level > floor and name not in GUARDED and not cls.startswith(D8):
        bad.append(f"  {name} needs API {level}")
if bad:
    sys.exit(f"Newer than min SDK {floor}:\n" + "\n".join(sorted(bad)))
print(f"API check OK: {len(refs)} references fit min SDK {floor}")
