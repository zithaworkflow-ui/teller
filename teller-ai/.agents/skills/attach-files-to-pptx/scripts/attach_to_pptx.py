#!/usr/bin/env python3

import argparse
import shutil
import sys
import tempfile
import zipfile
from pathlib import Path


IMAGE_SUFFIXES = {".png", ".jpg", ".jpeg", ".gif", ".bmp", ".tiff", ".tif", ".webp"}


def resolve_absolute(path_text):
    path = Path(path_text).expanduser().resolve(strict=True)
    if not path.is_file():
        raise ValueError(f"Not a readable file: {path}")
    return path


def insert_image(ppt_path, image_path):
    try:
        from pptx import Presentation
    except ImportError as error:
        raise RuntimeError("python-pptx is required for image insertion") from error

    presentation = Presentation(str(ppt_path))
    slide = presentation.slides.add_slide(presentation.slide_layouts[6])
    slide.shapes.add_picture(str(image_path), 0, 0)
    presentation.save(str(ppt_path))


def store_attachment(ppt_path, source_path):
    with zipfile.ZipFile(ppt_path, "r") as archive:
        if archive.testzip():
            raise RuntimeError("Target PPTX contains an invalid ZIP entry")

        with tempfile.TemporaryDirectory() as directory:
            temporary = Path(directory)
            archive.extractall(temporary)
            embeddings = temporary / "ppt" / "embeddings"
            embeddings.mkdir(parents=True, exist_ok=True)
            shutil.copy2(source_path, embeddings / source_path.name)

            with zipfile.ZipFile(ppt_path, "w", zipfile.ZIP_DEFLATED) as output:
                for path in sorted(temporary.rglob("*")):
                    if path.is_file():
                        output.write(path, path.relative_to(temporary).as_posix())


def verify(ppt_path, source_path):
    with zipfile.ZipFile(ppt_path, "r") as archive:
        names = set(archive.namelist())
    if source_path.suffix.lower() in IMAGE_SUFFIXES:
        return any(name.startswith("ppt/media/") for name in names)
    return f"ppt/embeddings/{source_path.name}" in names


def main():
    parser = argparse.ArgumentParser(description="Attach a file to a PPTX presentation")
    parser.add_argument("--ppt", required=True, help="Absolute path to the target PPTX")
    parser.add_argument("--file", required=True, help="Absolute path to the source file")
    args = parser.parse_args()

    ppt_path = resolve_absolute(args.ppt)
    source_path = resolve_absolute(args.file)
    if ppt_path.suffix.lower() != ".pptx":
        raise ValueError("Target must be a .pptx file")
    if not zipfile.is_zipfile(ppt_path):
        raise ValueError("Target is not a valid PPTX ZIP package")

    if source_path.suffix.lower() in IMAGE_SUFFIXES:
        insert_image(ppt_path, source_path)
    else:
        store_attachment(ppt_path, source_path)

    if not verify(ppt_path, source_path):
        raise RuntimeError("Attachment could not be found in the PPTX package")
    print(ppt_path)
    print(source_path)


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print(f"ERROR: {error}", file=sys.stderr)
        raise SystemExit(1)

