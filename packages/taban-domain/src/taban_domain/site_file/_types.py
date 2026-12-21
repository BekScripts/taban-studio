"""Constrained string types shared by the site file models.

Every pattern here must mean the same thing to Pydantic and to a JSON Schema
validator (ECMAScript regular expressions), because the exported schema is
checked on the TypeScript side too. Keep them simple.
"""

from typing import Annotated

from pydantic import StringConstraints

SLUG_PATTERN = r"^[a-z0-9]+(-[a-z0-9]+)*$"
PAGE_SLUG_PATTERN = r"^([a-z0-9]+(-[a-z0-9]+)*)?$"
COLOUR_PATTERN = r"^#[0-9a-fA-F]{6}$"
HTTPS_URL_PATTERN = r"^https://\S+$"
EMAIL_PATTERN = r"^[^@\s]+@[^@\s]+\.[^@\s]+$"
PHONE_PATTERN = r"^\+[1-9][0-9]{6,14}$"
TIME_PATTERN = r"^([01][0-9]|2[0-3]):[0-5][0-9]$"
COUNTRY_PATTERN = r"^[A-Z]{2}$"
# One path segment: lowercase letters, digits, ".", "_" and "-", but never "."
# or ".." on its own. Written without lookarounds so ECMAScript (ajv) and
# Python agree, and so there is nothing for a regex engine to disagree about.
_KEY_SEGMENT = r"([a-z0-9_-][a-z0-9._-]*|\.[a-z0-9_-][a-z0-9._-]*|\.\.[a-z0-9._-]+)"
STORAGE_KEY_PATTERN = rf"^{_KEY_SEGMENT}(/{_KEY_SEGMENT})*$"
CAPTIONS_KEY_PATTERN = rf"^({_KEY_SEGMENT}/)*[a-z0-9_-][a-z0-9._-]*\.vtt$"
LANGUAGE_TAG_PATTERN = r"^[a-z]{2,3}(-[A-Z]{2})?$"
# Only the providers' documented addresses for one video, so the section can
# name the provider and nothing else is ever linked from a video section.
# YouTube: watch, youtu.be and Shorts links, with the share (si) and start
# time (t) parameters its share button adds. Vimeo: public and unlisted
# (with a hash) videos. Instagram: posts and reels, with the share (igsh)
# parameter. TikTok: a video on an account, and the short vm.tiktok.com link.
# Written without lookarounds, so ECMAScript (ajv) reads it the same way.
_YOUTUBE_ID = r"[A-Za-z0-9_-]{11}"
_YOUTUBE_PARAM = r"(t=[0-9]+[hms]?([0-9]+[ms])?([0-9]+s)?|si=[A-Za-z0-9_-]{1,64})"
_VIDEO_LINK_FORMS = (
    rf"https://(www\.)?youtube\.com/watch\?v={_YOUTUBE_ID}(&{_YOUTUBE_PARAM})*",
    rf"https://youtu\.be/{_YOUTUBE_ID}(\?{_YOUTUBE_PARAM}(&{_YOUTUBE_PARAM})*)?",
    rf"https://(www\.)?youtube\.com/shorts/{_YOUTUBE_ID}(\?si=[A-Za-z0-9_-]{{1,64}})?",
    r"https://vimeo\.com/[0-9]{6,12}(/[0-9a-f]{6,20})?",
    r"https://(www\.)?instagram\.com/(p|reel)/[A-Za-z0-9_-]{5,40}/?(\?igsh=[A-Za-z0-9=_-]{1,64})?",
    r"https://(www\.)?tiktok\.com/@[A-Za-z0-9._]{2,24}/video/[0-9]{8,24}",
    r"https://vm\.tiktok\.com/[A-Za-z0-9]{5,16}/?",
)
VIDEO_LINK_PATTERN = "^(" + "|".join(_VIDEO_LINK_FORMS) + ")$"

PATTERN_HINTS: dict[str, str] = {
    SLUG_PATTERN: "lowercase letters, digits and single hyphens, for example 'drain-cleaning'",
    PAGE_SLUG_PATTERN: (
        "empty for the home page, otherwise lowercase letters, digits and single hyphens"
    ),
    COLOUR_PATTERN: "a colour written as #rrggbb, for example #1a6fb5",
    HTTPS_URL_PATTERN: "an absolute https:// URL",
    EMAIL_PATTERN: "an email address, for example leads@example.com",
    PHONE_PATTERN: "a phone number in international format, for example +15555550123",
    TIME_PATTERN: "a 24-hour time written as HH:MM, for example 08:30",
    COUNTRY_PATTERN: "a two-letter country code in capitals, for example US",
    STORAGE_KEY_PATTERN: (
        "a relative storage key: lowercase letters, digits, '.', '_' and '-' in segments"
        " joined by '/', with no '.' or '..' segment and no leading or trailing '/',"
        " for example clients/acme/van.jpg"
    ),
    CAPTIONS_KEY_PATTERN: (
        "a relative storage key for a WebVTT file, ending in .vtt, for example"
        " clients/acme/tour.en.vtt"
    ),
    LANGUAGE_TAG_PATTERN: "a language code, for example en or en-US",
    VIDEO_LINK_PATTERN: (
        "the address of one video on YouTube (watch, youtu.be or Shorts, with si or t),"
        " Vimeo (vimeo.com/<number>, or /<number>/<hash> when unlisted), Instagram"
        " (a post or a reel) or TikTok (tiktok.com/@<account>/video/<number> or"
        " vm.tiktok.com/<code>)"
    ),
}
"""A plain-language description of each pattern, used in error messages."""

Slug = Annotated[str, StringConstraints(pattern=SLUG_PATTERN, max_length=60)]
PageSlug = Annotated[str, StringConstraints(pattern=PAGE_SLUG_PATTERN, max_length=60)]
Colour = Annotated[str, StringConstraints(pattern=COLOUR_PATTERN)]
HttpsUrl = Annotated[str, StringConstraints(pattern=HTTPS_URL_PATTERN, max_length=2048)]
Email = Annotated[str, StringConstraints(pattern=EMAIL_PATTERN, max_length=254)]
Phone = Annotated[str, StringConstraints(pattern=PHONE_PATTERN)]
Time = Annotated[str, StringConstraints(pattern=TIME_PATTERN)]
CountryCode = Annotated[str, StringConstraints(pattern=COUNTRY_PATTERN)]

Label = Annotated[str, StringConstraints(min_length=1, max_length=30)]
Title = Annotated[str, StringConstraints(min_length=1, max_length=60)]
PlaceName = Annotated[str, StringConstraints(min_length=1, max_length=80)]
BusinessName = Annotated[str, StringConstraints(min_length=1, max_length=100)]
Heading = Annotated[str, StringConstraints(min_length=1, max_length=120)]
SeoDescription = Annotated[str, StringConstraints(min_length=1, max_length=160)]
Note = Annotated[str, StringConstraints(min_length=1, max_length=200)]
AltText = Annotated[str, StringConstraints(min_length=1, max_length=250)]
ShortText = Annotated[str, StringConstraints(min_length=1, max_length=300)]
StorageKey = Annotated[str, StringConstraints(pattern=STORAGE_KEY_PATTERN, max_length=300)]
CaptionsKey = Annotated[str, StringConstraints(pattern=CAPTIONS_KEY_PATTERN, max_length=300)]
LanguageTag = Annotated[str, StringConstraints(pattern=LANGUAGE_TAG_PATTERN)]
VideoLinkUrl = Annotated[str, StringConstraints(pattern=VIDEO_LINK_PATTERN, max_length=2048)]
LongText = Annotated[str, StringConstraints(min_length=1, max_length=2000)]
Price = Annotated[str, StringConstraints(min_length=1, max_length=24)]
"""A price as the business writes it: '$14', 'from $45', 'Market price'."""
Duration = Annotated[str, StringConstraints(min_length=1, max_length=24)]
"""How long a service takes, as the business writes it: '45 min'."""
