"""Generate the fixture sites' media: labelled images and a short video, not photographs.

Reads every `fixtures/sites/<slug>/site.json` and writes one file per media
asset into that site's `media/` folder, at the asset's storage key, width and
height. Each image is a two-colour gradient with a few boxes and a label such
as "Copperlark: van"; a video is the same picture with the gradient turning,
two seconds long. The colours come from a hash of the site and the asset id,
so the output is the same on every run with the same ffmpeg build.

Stdlib only. The drawing and encoding is done by `ffmpeg`, which must already
be installed; nothing is installed here. The generated files are committed,
so this only needs running after a fixture's media list changes. A video with
captions also gets its WebVTT file, two cues naming the fixture:

Usage:
    uv run scripts/generate_fixture_media.py            # via `make fixtures-media`
    uv run scripts/generate_fixture_media.py --sites fixtures/sites --only clovermint-lawn-co
"""

import argparse
import colorsys
import hashlib
import json
import shutil
import subprocess
import sys
import tempfile
from dataclasses import dataclass
from pathlib import Path

MAX_BYTES = 150_000
VIDEO_SECONDS = 2
# Videos that play for longer: a background loop and a section video. Every
# other video keeps VIDEO_SECONDS, so its file does not change.
LONGER_VIDEOS: dict[tuple[str, str], int] = {
    ("quillfeather-kitchen", "dining-room-loop"): 6,
    ("lumenpetal-nail-studio", "studio-tour"): 6,
}
VIDEO_FRAME_RATE = 24
FONT_CANDIDATES = (
    Path("/System/Library/Fonts/Supplemental/Arial.ttf"),
    Path("/Library/Fonts/Arial.ttf"),
    Path("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"),
    Path("/usr/share/fonts/dejavu/DejaVuSans.ttf"),
)


@dataclass(frozen=True)
class Asset:
    """One media asset of a fixture site, and where its file goes."""

    site: str
    business: str
    id: str
    kind: str
    width: int
    height: int
    path: Path
    captions: Path | None = None

    @property
    def seconds(self) -> int:
        """How long a video plays, in seconds."""
        return LONGER_VIDEOS.get((self.site, self.id), VIDEO_SECONDS)

    @property
    def label(self) -> str:
        """The text drawn on the picture, e.g. `Copperlark: van`."""
        return f"{self.business.split()[0]}: {self.id.replace('-', ' ')}"

    @property
    def seed(self) -> bytes:
        """Bytes that differ for every asset, to pick its colours and boxes from."""
        return hashlib.sha256(f"{self.site}/{self.id}".encode()).digest()


def main(argv: list[str] | None = None) -> int:
    """Generate the media for every fixture site.

    Args:
        argv: The arguments, without the program name. Defaults to `sys.argv`.

    Returns:
        0 when every file was written and is small enough, 1 otherwise.
    """
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument(
        "--sites",
        type=Path,
        default=Path("fixtures/sites"),
        help="the folder holding one <slug>/site.json per fixture (default: fixtures/sites)",
    )
    parser.add_argument("--only", help="generate for this fixture slug alone")
    parser.add_argument("--ffmpeg", default="ffmpeg", help="the ffmpeg program to run")
    parser.add_argument(
        "--font", type=Path, help="a TrueType font for the labels (default: Arial or DejaVu Sans)"
    )
    args = parser.parse_args(argv)

    ffmpeg = shutil.which(args.ffmpeg)
    if ffmpeg is None:
        print(f"{args.ffmpeg} was not found. Install ffmpeg; this script installs nothing.")
        return 1
    font = args.font or next((path for path in FONT_CANDIDATES if path.exists()), None)
    if font is None or not font.exists():
        print("No font found for the labels. Pass one with --font <file.ttf>.")
        return 1

    site_files = sorted(args.sites.glob("*/site.json"))
    if args.only is not None:
        site_files = [path for path in site_files if path.parent.name == args.only]
    if not site_files:
        print(f"No fixture site files found under {args.sites}.")
        return 1

    too_large: list[Path] = []
    written = 0
    for site_file in site_files:
        for asset in _assets(site_file):
            asset.path.parent.mkdir(parents=True, exist_ok=True)
            _generate(ffmpeg, font, asset)
            size = asset.path.stat().st_size
            written += 1
            print(f"  {asset.path}  {asset.width}x{asset.height}  {size // 1000} KB")
            if asset.captions is not None:
                _write_captions(asset, asset.captions)
                written += 1
                print(f"  {asset.captions}  captions")
            if size > MAX_BYTES:
                too_large.append(asset.path)

    print(f"Wrote {written} files for {len(site_files)} fixture sites.")
    if too_large:
        names = ", ".join(str(path) for path in too_large)
        print(f"Over {MAX_BYTES // 1000} KB, too large to commit: {names}")
        return 1
    return 0


def _assets(site_file: Path) -> list[Asset]:
    site = json.loads(site_file.read_text(encoding="utf-8"))
    folder = site_file.parent
    return [
        Asset(
            site=folder.name,
            business=site["business"]["name"],
            id=media["id"],
            kind=media["kind"],
            width=media["width"],
            height=media["height"],
            path=folder / "media" / media["storage_key"],
            captions=(
                folder / "media" / media["captions"]["storage_key"]
                if media.get("captions")
                else None
            ),
        )
        for media in site.get("media", [])
    ]


def _write_captions(asset: Asset, path: Path) -> None:
    """Write a video's WebVTT captions: two cues, splitting its length in half."""
    half = asset.seconds / 2

    def stamp(seconds: float) -> str:
        return f"00:00:{seconds:06.3f}"

    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        "WEBVTT\n\n"
        f"{stamp(0)} --> {stamp(half)}\n{asset.label}\n\n"
        f"{stamp(half)} --> {stamp(asset.seconds)}\n"
        "A fictional video, made as test data.\n",
        encoding="utf-8",
    )


def _colour(hue: float, saturation: float, value: float) -> str:
    red, green, blue = colorsys.hsv_to_rgb(hue % 1.0, saturation, value)
    return f"0x{round(red * 255):02x}{round(green * 255):02x}{round(blue * 255):02x}"


def _filters(asset: Asset, font: Path, label_file: Path) -> tuple[str, str]:
    """The gradient source and the filter chain that draws boxes and the label."""
    seed = asset.seed
    hue = seed[0] / 255
    width, height = asset.width, asset.height
    source = (
        f"gradients=s={width}x{height}:c0={_colour(hue, 0.55, 0.45)}"
        f":c1={_colour(hue + 0.08, 0.35, 0.85)}:nb_colors=2:seed={seed[1]}"
        f":x0=0:y0=0:x1={width}:y1={height}"
    )
    boxes = []
    for index in range(3):
        left = seed[2 + index] / 255 * 0.6
        top = seed[5 + index] / 255 * 0.6
        box_width = 0.15 + seed[8 + index] / 255 * 0.25
        box_height = 0.15 + seed[11 + index] / 255 * 0.25
        shade = _colour(hue + 0.5 + index * 0.07, 0.3, 0.95)
        boxes.append(
            f"drawbox=x={round(left * width)}:y={round(top * height)}"
            f":w={round(box_width * width)}:h={round(box_height * height)}"
            f":color={shade}@0.25:t=fill"
        )
    text = (
        f"drawtext=fontfile={font}:textfile={label_file}:fontsize={round(width / 18)}"
        ":fontcolor=white:box=1:boxcolor=black@0.55"
        f":boxborderw={round(width / 60)}:x=(w-text_w)/2:y=(h-text_h)/2"
    )
    return source, ",".join([*boxes, text])


def _generate(ffmpeg: str, font: Path, asset: Asset) -> None:
    """Write one asset's file with ffmpeg, without any metadata or timestamps."""
    with tempfile.TemporaryDirectory() as scratch:
        label_file = Path(scratch) / "label.txt"
        label_file.write_text(asset.label, encoding="utf-8")
        source, chain = _filters(asset, font, label_file)
        command = [ffmpeg, "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi"]
        if asset.kind == "video":
            command += [
                "-i",
                f"{source}:speed=0.02:rate={VIDEO_FRAME_RATE}:duration={asset.seconds}",
                "-vf",
                chain,
                "-c:v",
                "libx264",
                "-preset",
                "slow",
                "-crf",
                "30",
                "-pix_fmt",
                "yuv420p",
                "-threads",
                "1",
                "-an",
                "-movflags",
                "+faststart",
            ]
        else:
            command += [
                "-i",
                f"{source}:speed=0.00001:rate=1:duration=1",
                "-vf",
                chain,
                "-frames:v",
                "1",
                "-q:v",
                "5",
            ]
        command += ["-map_metadata", "-1", "-fflags", "+bitexact", "-flags:v", "+bitexact"]
        command.append(str(asset.path))
        result = subprocess.run(command, capture_output=True, text=True, check=False)  # noqa: S603
        if result.returncode != 0:
            print(result.stderr, file=sys.stderr)
            raise SystemExit(f"ffmpeg failed for {asset.path}")


if __name__ == "__main__":
    raise SystemExit(main())
