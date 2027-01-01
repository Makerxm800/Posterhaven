"""Build Posterhaven Sans woff2 weights from Bricolage Grotesque variable TTF.
Usage: python3 build.py <BricolageGrotesque[opsz,wdth,wght].ttf> <outdir>
Posterhaven Sans is a customized version of Bricolage Grotesque
(Copyright 2022 The Bricolage Grotesque Project Authors), SIL OFL 1.1:
static weights instanced at a UI optical size, renamed, latin-subset.
It is not an original typeface."""
import sys, os
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont
from fontTools import subset

SRC, OUT = sys.argv[1], sys.argv[2]
os.makedirs(OUT, exist_ok=True)
WEIGHTS = [(400,"Regular"),(500,"Medium"),(600,"SemiBold"),(700,"Bold"),(800,"ExtraBold")]
UNICODES = ("U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,"
            "U+0304,U+0308,U+0329,U+2000-206F,U+2074,U+20AC,U+2122,"
            "U+2190-2193,U+2212,U+2215,U+FEFF,U+FFFD")
for wght, style in WEIGHTS:
    f = TTFont(SRC)
    instantiateVariableFont(f, {"opsz":32,"wght":wght,"wdth":100}, inplace=True)
    opts = subset.Options(flavor="woff2", layout_features=["kern","liga","tnum"],
                          name_IDs=["*"], notdef_outline=True, recalc_bounds=True)
    ss = subset.Subsetter(options=opts)
    cps=[]
    for part in UNICODES.split(","):
        part=part.strip()[2:]
        if "-" in part:
            a,b=part.split("-"); cps+=range(int(a,16),int(b,16)+1)
        else: cps.append(int(part,16))
    ss.populate(unicodes=cps)
    ss.subset(f)
    fam = "Posterhaven Sans"
    full = f"{fam} {style}" if style!="Regular" else f"{fam} Regular"
    ps = "PosterhavenSans-" + style
    name = f["name"]
    def setname(id_, s):
        name.setName(s, id_, 3, 1, 0x409); name.setName(s, id_, 1, 0, 0)
    setname(1, fam if style in ("Regular","Bold") else f"{fam} {style}")
    setname(2, style if style in ("Regular","Bold") else "Regular")
    setname(3, f"1.000;Posterhaven;{ps}")
    setname(4, full)
    setname(6, ps)
    setname(16, fam); setname(17, style)
    setname(0, "Copyright 2022 The Bricolage Grotesque Project Authors "
               "(https://github.com/ateliertriay/bricolage). Posterhaven Sans is a "
               "modified version, renamed and instanced for Posterhaven.")
    setname(13, "This Font Software is licensed under the SIL Open Font License, "
                "Version 1.1. This license is available with a FAQ at: https://scripts.sil.org/OFL")
    setname(14, "https://scripts.sil.org/OFL")
    setname(10, "Posterhaven Sans: customized from Bricolage Grotesque (SIL OFL), "
                "static UI weights, latin subset. Not an original typeface.")
    f["OS/2"].usWeightClass = wght
    f["head"].fontRevision = 1.0
    # Bold/regular style bits
    fs = f["OS/2"].fsSelection
    fs &= ~0x21  # clear italic+bold
    fs |= 0x40 if style=="Regular" else (0x20 if style=="Bold" else 0)
    f["OS/2"].fsSelection = fs
    f["head"].macStyle = 1 if style=="Bold" else 0
    f.flavor = "woff2"
    out = os.path.join(OUT, f"posterhaven-sans-{wght}.woff2")
    f.save(out)
    print(out, os.path.getsize(out))
