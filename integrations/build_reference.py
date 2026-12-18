"""Build aggregate-only reference files on a machine authorized to read the data."""
import argparse
import io
import json
import shutil
import tempfile
import urllib.parse
import urllib.request
import zipfile
from pathlib import Path

import numpy as np
from PIL import Image, ImageOps

DATASET = "yxwjgcndg2"
SOURCES = ("eyehealer", "sbvpi", "conjunctiva")
IMAGE_TYPES = {".jpg", ".jpeg", ".png", ".webp", ".bmp", ".tif", ".tiff"}


def public_archive(destination):
    """Download only the original Images archive, never annotation archives."""
    url = f"https://data.mendeley.com/public-api/datasets/{DATASET}?version=1"
    with urllib.request.urlopen(url, timeout=40) as response:
        meta = json.load(response)
    if str(meta.get("version")) != "1" or meta.get("id") != DATASET:
        raise ValueError("Unexpected Mendeley dataset or version")
    matches = [f for f in meta["files"] if Path(f.get("filename") or f.get("name") or "").stem.strip().lower() == "images"]
    if len(matches) != 1:
        raise ValueError("Cannot identify Images archive. Use an official local export.")
    file = matches[0]
    link = file.get("content_details",{}).get("download_url") or file.get("download_url") or ""
    parsed = urllib.parse.urlsplit(link)
    if parsed.scheme != "https" or not (parsed.hostname or "").endswith(".mendeley.com"):
        raise ValueError("Unexpected Mendeley download host. Use the official local export.")
    with urllib.request.urlopen(link, timeout=180) as response, destination.open("wb") as target:
        shutil.copyfileobj(response, target, 1024 * 1024)
    if not zipfile.is_zipfile(destination):
        raise ValueError("Unpack the official Images archive and use --images instead.")


def files(path):
    if path.is_dir():
        for item in sorted(path.rglob("*")):
            if item.is_file() and item.suffix.lower() in IMAGE_TYPES and not item.is_symlink():
                yield item.relative_to(path), item.read_bytes()
    else:
        with zipfile.ZipFile(path) as archive:
            for item in archive.infolist():
                key = Path(item.filename)
                if key.is_absolute() or ".." in key.parts or "__MACOSX" in key.parts:
                    continue
                if not item.is_dir() and key.suffix.lower() in IMAGE_TYPES and not key.name.startswith("."):
                    if item.file_size > 128 * 1024 * 1024:
                        raise ValueError("Oversized image in reference archive")
                    yield key, archive.read(item)


def sclera_ab(pixels):
    # Match the website's sRGB/D65 conversion and colour filters. The masks
    # must be binary sclera annotations, not iris, lesion or conjunctiva masks.
    rgb = pixels.astype(np.float64) / 255
    top, low = rgb.max(axis=1), rgb.min(axis=1)
    rgb = rgb[(top >= .42) & ((top - low) <= .68 * top)]
    if len(rgb) < 80:
        return None
    linear = np.where(rgb > .04045, ((rgb + .055) / 1.055) ** 2.4, rgb / 12.92)
    xyz = linear @ np.array([[.4124, .2126, .0193], [.3576, .7152, .1192], [.1805, .0722, .9505]])
    xyz /= [.95047, 1., 1.08883]
    x, y, z = np.where(xyz > .008856, np.cbrt(xyz), 7.787 * xyz + 16 / 116).T
    usable = 116 * y - 16 >= 38
    if usable.sum() < 80:
        return None
    return float(np.median(500 * (x-y)[usable])), float(np.median(200 * (y-z)[usable]))


def summarize(source, version, images, masks=None):
    if source not in SOURCES or not version.strip() or len(version)>80:
        raise ValueError("Invalid dataset identifier or version")
    if source == "conjunctiva" and (masks or version != DATASET + ".1"):
        raise ValueError("Conjunctiva is not a sclera reference; only version 1 is supported")
    columns = {key: [] for key in ("brightness", "clipped", "aStar", "bStar")}
    for key, raw in files(images):
        with Image.open(io.BytesIO(raw)) as im:
            if im.mode not in ("RGB", "RGBA") or min(im.size)<4:
                raise ValueError("Use a directory of original sRGB photographs only")
            rgb = np.array(ImageOps.exif_transpose(im).convert("RGB"))
        grey = rgb[1:-1,1:-1].mean(axis=2)
        columns["brightness"].append(float(grey.mean()))
        columns["clipped"].append(float(((grey < 10) | (grey > 245)).mean() * 100))
        if masks:
            path = masks / key.with_suffix(".png")
            if not path.is_file():
                continue
            with Image.open(path) as im:
                mask = np.array(im.convert("L"))
            if mask.shape != rgb.shape[:2] or not np.isin(mask,[0,255]).all():
                raise ValueError("Expected aligned binary 0/255 sclera mask")
            ab = sclera_ab(rgb[mask == 255])
            if ab is not None:
                columns["aStar"].append(ab[0])
                columns["bStar"].append(ab[1])
    count = len(columns["brightness"])
    if not count or (masks and not columns["aStar"]):
        raise ValueError("No usable reference images or no matching valid sclera masks")
    metrics = {}
    for key, values in columns.items():
        if values:
            q25, median, q75 = np.percentile(values, [25, 50, 75]).round(5).tolist()
            metrics[key] = dict(n=len(values), q25=q25, median=median, q75=q75)
    output = dict(schema="colorsafe-reference/1", source=source, version=version, count=count, metrics=metrics)
    if masks:
        output["colorRegion"] = "sclera-srgb-d65"
    if source=="conjunctiva":
        output["citation"]="Rahman et al., Eye Conjunctiva Segmentation Dataset, Mendeley Data V1, doi:10.17632/yxwjgcndg2.1, CC BY 4.0. Derived statistics."
    return output


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", choices=SOURCES)
    parser.add_argument("--version")
    parser.add_argument("--images", type=Path, help="Original photos only, in a folder or ZIP")
    parser.add_argument("--sclera-masks", type=Path, help="Matching directory of binary white-on-black PNG masks")
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    if args.output.resolve() in [Path.cwd().resolve(), Path(__file__).resolve().parents[1]]:
        parser.error("Choose a dedicated summary output directory")
    if args.source!="conjunctiva" and not (args.images and args.version):
        parser.error("Supply an authorized export with --images and --version")
    with tempfile.TemporaryDirectory() as tmp:
        images=args.images
        if not images:
            images=Path(tmp)/"images.zip"
            public_archive(images)
        report=summarize(args.source, args.version or DATASET+".1", images, args.sclera_masks)
        if not args.images and report["count"]!=547:
            raise ValueError("Expected the complete v1 archive with 547 images")
        dest=args.output
        dest.mkdir(parents=True,exist_ok=True)
        with tempfile.NamedTemporaryFile(dir=dest,mode="w",delete=False) as f:
            json.dump(report,f,allow_nan=False)
        Path(f.name).replace(dest/(args.source+".json"))
        print(args.source,report["count"],"images summarized")


if __name__ == "__main__":
    main()
