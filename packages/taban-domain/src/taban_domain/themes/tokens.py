"""The theme tokens: the whole design vocabulary the sections draw from.

Every theme defines every token. Sections read them as CSS custom properties
(see `docs/reference/themes.md` for the names) and use nothing else.
"""

from itertools import pairwise
from typing import Annotated, Literal, Self

from pydantic import BaseModel, ConfigDict, Field, StrictInt, StringConstraints, model_validator

LOWERCASE_COLOUR_PATTERN = r"^#[0-9a-f]{6}$"

TokenColour = Annotated[str, StringConstraints(pattern=LOWERCASE_COLOUR_PATTERN)]
FontStack = Annotated[str, StringConstraints(min_length=1, max_length=300)]
Rem = Annotated[float, Field(gt=0, le=20)]
LineHeight = Annotated[float, Field(ge=1, le=2)]

ColourRole = Literal[
    "background",
    "surface",
    "text",
    "muted_text",
    "border",
    "primary",
    "on_primary",
    "accent",
    "on_accent",
]
"""The name of one colour token."""

ButtonStyle = Literal["solid", "pill"]
Shadow = Literal["subtle", "soft", "glow", "flat"]
FontFile = Literal[
    "inter",
    "fraunces",
    "source-sans-3",
    "archivo",
    "cormorant",
    "jost",
    "playfair-display",
    "figtree",
    "anton",
    "instrument-sans",
]
"""A font file the section library ships: a Latin-subset woff2, variable where the
family has one."""
FallbackFont = Literal["Arial", "Georgia"]
"""A font every device has, shown until the real one arrives."""
Percent = Annotated[float, Field(ge=0, le=200)]


class _TokenModel(BaseModel):
    """A theme token model: unknown fields are rejected, and values never change."""

    model_config = ConfigDict(extra="forbid", frozen=True)


class ThemeColours(_TokenModel):
    """The colour roles. Every value is lowercase `#rrggbb`."""

    background: TokenColour = Field(description="The page background.")
    surface: TokenColour = Field(description="Cards and bands that sit on the background.")
    text: TokenColour = Field(description="Body text and headings.")
    muted_text: TokenColour = Field(description="Secondary text: captions, notes, small print.")
    border: TokenColour = Field(description="Borders and dividers, including form fields.")
    primary: TokenColour = Field(
        description="The main brand colour: buttons, links, focus outlines. Also used as text, "
        "so it must read on the background and the surface."
    )
    on_primary: TokenColour = Field(description="Text and icons on a primary fill.")
    accent: TokenColour = Field(
        description="A second brand colour, used only as a fill (badges, highlights), "
        "never as text or a thin line."
    )
    on_accent: TokenColour = Field(description="Text and icons on an accent fill.")


PHONE_WIDTH_PX = 375
"""The screen width a fluid size's `at_phone` value is reached at, and below."""
DESKTOP_WIDTH_PX = 1280
"""The screen width a fluid size's `at_desktop` value is reached at, and above."""


class FluidSize(_TokenModel):
    """A size in rem that grows with the screen, from a phone to a desktop.

    It becomes a CSS `clamp()`: `at_phone` on screens up to 375px wide,
    `at_desktop` from 1280px, and a straight line between. No breakpoint.
    """

    at_phone: Rem = Field(description="The size on a 375px screen and narrower, in rem.")
    at_desktop: Rem = Field(description="The size on a 1280px screen and wider, in rem.")

    @model_validator(mode="after")
    def _check_grows(self) -> Self:
        if self.at_desktop < self.at_phone:
            raise ValueError("at_desktop must not be smaller than at_phone")
        return self


class ThemeScrim(_TokenModel):
    """The dark veil drawn over a photograph so text can sit on it, and its text colour.

    The one place text is drawn on a picture without a solid panel (ADR 0013).
    The scrim covers the whole picture. A test blends it, at its opacity, over
    a pure white and a pure black pixel, the two extremes a photo can show,
    and `text` must reach 4.5:1 against both results. A site file's colour
    overrides never change it.
    """

    colour: TokenColour = Field(description="The scrim's colour: a dark one.")
    opacity: float = Field(
        ge=0.5, le=1, description="How much of the picture the scrim hides, from 0.5 to 1."
    )
    text: TokenColour = Field(
        description="Text, icons and the button's fill on the scrim: near white."
    )


class TypeScale(_TokenModel):
    """Six fluid font sizes, from small to display, each larger than the one before."""

    small: FluidSize = Field(description="Small print, captions and labels.")
    body: FluidSize = Field(description="Body text.")
    lead: FluidSize = Field(description="An introductory paragraph.")
    subheading: FluidSize = Field(description="Card and sub-section headings.")
    heading: FluidSize = Field(description="Section headings.")
    display: FluidSize = Field(description="The page's main heading.")

    @model_validator(mode="after")
    def _check_increasing(self) -> Self:
        steps = [self.small, self.body, self.lead, self.subheading, self.heading, self.display]
        for earlier, later in pairwise(steps):
            if later.at_phone <= earlier.at_phone or later.at_desktop <= earlier.at_desktop:
                raise ValueError("each step of the type scale must be larger than the one before")
        return self


class FontFace(_TokenModel):
    """A web font a theme uses, and the device font that stands in while it loads.

    The font is shown with `font-display: swap`. Until it arrives the page
    uses `fallback_font`, resized and shifted by the four override numbers so
    that its lines take the same room and nothing moves when the swap happens.
    The numbers come from the two fonts' published metrics; a test recomputes
    them.
    """

    family: Annotated[str, StringConstraints(min_length=1, max_length=60)] = Field(
        description="The font's family name, as CSS uses it, e.g. `Inter`."
    )
    file: FontFile = Field(description="Which shipped font file holds it.")
    weight_min: StrictInt = Field(
        ge=100, le=900, multiple_of=100, description="The lightest weight the file holds."
    )
    weight_max: StrictInt = Field(
        ge=100, le=900, multiple_of=100, description="The heaviest weight the file holds."
    )
    fallback_font: FallbackFont = Field(
        description="The device font shown until the web font arrives."
    )
    size_adjust: Percent = Field(description="The fallback's `size-adjust`, in percent.")
    ascent_override: Percent = Field(description="The fallback's `ascent-override`, in percent.")
    descent_override: Percent = Field(description="The fallback's `descent-override`, in percent.")
    line_gap_override: Percent = Field(
        description="The fallback's `line-gap-override`, in percent."
    )

    @model_validator(mode="after")
    def _check_weights(self) -> Self:
        if self.weight_max < self.weight_min:
            raise ValueError("weight_max must not be smaller than weight_min")
        return self


class ThemeTypography(_TokenModel):
    """Fonts, weights, line heights, letter spacing and the type scale."""

    heading_font: FontStack = Field(
        description="The CSS font stack for headings: the heading face's family, its "
        "fallback face, then device fonts."
    )
    body_font: FontStack = Field(
        description="The CSS font stack for everything else, built the same way."
    )
    heading_face: FontFace = Field(description="The web font for headings.")
    body_face: FontFace = Field(description="The web font for everything else.")
    heading_weight: StrictInt = Field(
        ge=400, le=900, multiple_of=100, description="The font weight of headings, 400 to 900."
    )
    body_line_height: LineHeight = Field(description="The line height of body text, unitless.")
    heading_line_height: LineHeight = Field(
        description="The line height of the page's main heading, unitless. Smaller headings "
        "are set a little looser."
    )
    heading_letter_spacing: float = Field(
        ge=-0.05,
        le=0.05,
        description="The letter spacing of the page's main heading, in em. Negative tightens. "
        "Smaller headings take less.",
    )
    scale: TypeScale = Field(description="The font sizes.")
    small_heading_face: Literal["heading", "body"] = Field(
        default="heading",
        description="The face of headings drawn at subheading size (card titles, people's "
        "names, the wordmark, footer titles): heading, or body in bold, for a display face "
        "that is only for large sizes.",
    )

    @model_validator(mode="after")
    def _check_faces(self) -> Self:
        faces = ((self.heading_font, self.heading_face), (self.body_font, self.body_face))
        for stack, face in faces:
            if face.family not in stack or f"{face.family} Fallback" not in stack:
                raise ValueError(
                    f"a font stack must name its face's family ({face.family}) "
                    f'and its fallback face ("{face.family} Fallback")'
                )
        if not self.heading_face.weight_min <= self.heading_weight <= self.heading_face.weight_max:
            raise ValueError("heading_weight must be a weight the heading face holds")
        return self


class ThemeShape(_TokenModel):
    """Corners, buttons and shadows."""

    radius_small: float = Field(
        ge=0, le=5, description="The corner radius of buttons, inputs and badges, in rem."
    )
    radius_large: float = Field(
        ge=0, le=5, description="The corner radius of cards and images, in rem."
    )
    button_style: ButtonStyle = Field(
        description="solid: a primary fill; pill: a primary fill with fully rounded ends. "
        "The primary button is filled in every theme."
    )
    shadow: Shadow = Field(
        description="How cards are lifted. subtle: a faint shadow; soft: a wider, softer one; "
        "glow: a thin ring and a deep shadow, for a dark background; flat: no shadow, the "
        "card held by its border alone."
    )

    @model_validator(mode="after")
    def _check_radii(self) -> Self:
        if self.radius_small > self.radius_large:
            raise ValueError("radius_small must not be larger than radius_large")
        return self


class ThemeLayout(_TokenModel):
    """Page layout."""

    content_width: float = Field(
        ge=30, le=100, description="The maximum width of a section's content column, in rem."
    )
    section_space: FluidSize = Field(
        description="The space above and below a section's content, tighter on phones."
    )
    text_width: StrictInt = Field(
        ge=45, le=90, description="The longest line of running text, in characters (`ch`)."
    )


class ThemeTokens(_TokenModel):
    """Every token one theme defines."""

    colours: ThemeColours = Field(description="The colour roles.")
    scrim: ThemeScrim = Field(description="The veil over a cover photograph, and its text.")
    typography: ThemeTypography = Field(description="Fonts, line heights and sizes.")
    space: tuple[Rem, ...] = Field(
        min_length=7,
        max_length=7,
        description="The spacing scale: seven steps in rem, each larger than the one before.",
    )
    shape: ThemeShape = Field(description="Corners, buttons and shadows.")
    layout: ThemeLayout = Field(description="Page layout.")

    @model_validator(mode="after")
    def _check_space(self) -> Self:
        if any(later <= earlier for earlier, later in pairwise(self.space)):
            raise ValueError("each step of the spacing scale must be larger than the one before")
        return self
