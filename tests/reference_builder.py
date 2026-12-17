import json
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path
from PIL import Image

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"integrations"))
from build_reference import summarize

with tempfile.TemporaryDirectory() as tmp:
    root=Path(tmp)
    images, masks = root/"images",root/"masks"
    images.mkdir()
    masks.mkdir()
    for i,color in enumerate([(193,165,142),(135,135,135)]):
        Image.new("RGB",(32,32),color).save(images/f"private-{i}.png")
        Image.new("L",(32,32),255).save(masks/f"private-{i}.png")
    with zipfile.ZipFile(root/"images.zip","w") as z:
        for p in images.iterdir():
            z.write(p,p.name)
    result=summarize("conjunctiva","yxwjgcndg2.1",root/"images.zip")
    assert set(result["metrics"])=={"brightness","clipped"}
    assert result["count"]==2
    assert "private-" not in json.dumps(result)
    # Cross-check the independent implementation with the browser conversion.
    js='''global.window=global;require("./modules/eye-analyzer.js");
    const e=EyeAnalyzer.prototype;
    console.log(JSON.stringify([[193,165,142],[135,135,135]].map(p=>e.rgbToLab(...p))))'''
    lab=json.loads(subprocess.check_output(["node","-e",js]))
    for source in ("sbvpi","eyehealer"):
        result=summarize(source,"test",images,masks)
        for key in ("a","b"):
            assert abs(result["metrics"][key+"Star"]["median"]-sum(p[key] for p in lab)/2)<.00001
    try:
        summarize("conjunctiva","yxwjgcndg2.1",images,masks)
        raise AssertionError("Wrong tissue accepted")
    except ValueError:
        pass
    print("Reference build, masks, ZIP, CIELAB parity and tissue separation passed.")
