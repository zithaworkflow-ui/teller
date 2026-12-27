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


def insert_image(xlsx_path, image_path):
    try:
        from openpyxl import load_workbook
    except ImportError as error:
        raise RuntimeError("openpyxl is required for image insertion") from error

    try:
        from openpyxl.drawing.image import Image
    except ImportError as error:
        raise RuntimeError("openpyxl image support is unavailable") from error

    workbook = load_workbook(str(xlsx_path))
    sheet = workbook.create_sheet(title="Attachments")
    sheet.add_image(Image(str(image_path)), "A1")
    workbook.save(str(xlsx_path))


def store_attachment(xlsx_path, source_path):
    with zipfile.ZipFile(xlsx_path, "r") as archive:
        if archive.testzip():
            raise RuntimeError("Target XLSX contains an invalid ZIP entry")

        with tempfile.TemporaryDirectory() as directory:
            temporary = Path(directory)
            archive.extractall(temporary)
            embeddings = temporary / "xl" / "embeddings"
            embeddings.mkdir(parents=True, exist_ok=True)
            shutil.copy2(source_path, embeddings / source_path.name)

            with zipfile.ZipFile(xlsx_path, "w", zipfile.ZIP_DEFLATED) as output:
                for path in sorted(temporary.rglob("*")):
                    if path.is_file():
                        output.write(path, path.relative_to(temporary).as_posix())


def verify(xlsx_path, source_path):
    with zipfile.ZipFile(xlsx_path, "r") as archive:
        names = set(archive.namelist())
    if source_path.suffix.lower() in IMAGE_SUFFIXES:
        return any(name.startswith("xl/media/") for name in names)
    return f"xl/embeddings/{source_path.name}" in names


def main():
    parser = argparse.ArgumentParser(description="Attach a file to an XLSX workbook")
    parser.add_argument("--xlsx", required=True, help="Absolute path to the target XLSX")
    parser.add_argument("--file", required=True, help="Absolute path to the source file")
    args = parser.parse_args()

    xlsx_path = resolve_absolute(args.xlsx)
    source_path = resolve_absolute(args.file)
    if xlsx_path.suffix.lower() != ".xlsx":
        raise ValueError("Target must be a .xlsx file")
    if not zipfile.is_zipfile(xlsx_path):
        raise ValueError("Target is not a valid XLSX ZIP package")

    if source_path.suffix.lower() in IMAGE_SUFFIXES:
        insert_image(xlsx_path, source_path)
    else:
        store_attachment(xlsx_path, source_path)

    if not verify(xlsx_path, source_path):
        raise RuntimeError("Attachment could not be found in the XLSX package")
    print(xlsx_path)
    print(source_path)


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print(f"ERROR: {error}", file=sys.stderr)
        raise SystemExit(1)
