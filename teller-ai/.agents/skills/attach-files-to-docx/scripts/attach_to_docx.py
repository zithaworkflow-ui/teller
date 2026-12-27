#!/usr/bin/env python3

import argparse
import mimetypes
import shutil
import tempfile
import zipfile
from pathlib import Path


def resolve_absolute(path_text):
    path = Path(path_text).expanduser().resolve(strict=True)
    if not path.is_file():
        raise ValueError(f"Not a readable file: {path}")
    return path


def attach_image(doc_path, source_path):
    try:
        from docx import Document
    except ImportError as error:
        raise RuntimeError("python-docx is required for image insertion") from error

    insertion_path = source_path
    temporary_directory = None
    if source_path.suffix.lower() in {".webp", ".svg"}:
        try:
            from PIL import Image
        except ImportError as error:
            raise RuntimeError("Pillow is required for WebP/SVG image conversion") from error

        temporary_directory = tempfile.TemporaryDirectory()
        insertion_path = Path(temporary_directory.name) / "attached-image.png"
        with Image.open(source_path) as image:
            image.convert("RGBA").save(insertion_path, "PNG")

    try:
        document = Document(str(doc_path))
        document.add_picture(str(insertion_path), width=None)
        document.save(str(doc_path))
    finally:
        if temporary_directory:
            temporary_directory.cleanup()


def attach_package_file(doc_path, source_path):
    with zipfile.ZipFile(doc_path, "r") as archive:
        test_result = archive.testzip()
        if test_result:
            raise RuntimeError(f"Invalid DOCX ZIP entry: {test_result}")

        with tempfile.TemporaryDirectory() as temporary_directory:
            temporary = Path(temporary_directory)
            archive.extractall(temporary)

            embeddings = temporary / "word" / "embeddings"
            embeddings.mkdir(parents=True, exist_ok=True)
            shutil.copy2(source_path, embeddings / source_path.name)

            verification_name = f"word/embeddings/{source_path.name}"
            with zipfile.ZipFile(doc_path, "w", zipfile.ZIP_DEFLATED) as output:
                for path in sorted(temporary.rglob("*")):
                    if path.is_file():
                        output.write(path, path.relative_to(temporary).as_posix())
                output.write(source_path, verification_name)


def verify_attachment(doc_path, source_path):
    image_suffixes = {".png", ".jpg", ".jpeg", ".gif", ".bmp", ".tiff", ".tif", ".webp"}
    with zipfile.ZipFile(doc_path, "r") as archive:
        names = set(archive.namelist())
        if source_path.suffix.lower() in image_suffixes:
            return any(name.startswith("word/media/") for name in names)
        return f"word/embeddings/{source_path.name}" in names


def main():
    parser = argparse.ArgumentParser(description="Attach a file to a DOCX document")
    parser.add_argument("--doc", required=True, help="Absolute path to the target DOCX")
    parser.add_argument("--file", required=True, help="Absolute path to the source file")
    args = parser.parse_args()

    doc_path = resolve_absolute(args.doc)
    source_path = resolve_absolute(args.file)

    if doc_path.suffix.lower() != ".docx":
        raise ValueError("Target must be a .docx file")
    if not zipfile.is_zipfile(doc_path):
        raise ValueError("Target is not a valid DOCX ZIP package")

    mime_type, _ = mimetypes.guess_type(source_path.name)
    if mime_type and mime_type.startswith("image/"):
        attach_image(doc_path, source_path)
    else:
        attach_package_file(doc_path, source_path)

    if not verify_attachment(doc_path, source_path):
        raise RuntimeError("Attachment could not be found in the DOCX package")

    print(str(doc_path))
    print(str(source_path))


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print(f"ERROR: {error}", file=__import__("sys").stderr)
        raise SystemExit(1)
