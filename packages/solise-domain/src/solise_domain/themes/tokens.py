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

ButtonStyle = Literal["solid", "outline", "pill"]
Shadow = Literal["none", "soft"]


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


class TypeScale(_TokenModel):
    """Six font sizes in rem, from small to display, each larger than the one before."""

    small: Rem = Field(description="Small print, captions and labels, in rem.")
    body: Rem = Field(description="Body text, in rem.")
    lead: Rem = Field(description="An introductory paragraph, in rem.")
    subheading: Rem = Field(description="Card and sub-section headings, in rem.")
    heading: Rem = Field(description="Section headings, in rem.")
    display: Rem = Field(description="The hero heading, in rem.")

    @model_validator(mode="after")
    def _check_increasing(self) -> Self:
        steps = [self.small, self.body, self.lead, self.subheading, self.heading, self.display]
        if any(later <= earlier for earlier, later in pairwise(steps)):
            raise ValueError("each step of the type scale must be larger than the one before")
        return self


class ThemeTypography(_TokenModel):
    """Fonts, weights, line heights and the type scale. Fonts are system font stacks."""

    heading_font: FontStack = Field(description="The CSS font stack for headings.")
    body_font: FontStack = Field(description="The CSS font stack for everything else.")
    heading_weight: StrictInt = Field(
        ge=400, le=900, multiple_of=100, description="The font weight of headings, 400 to 900."
    )
    body_line_height: LineHeight = Field(description="The line height of body text, unitless.")
    heading_line_height: LineHeight = Field(description="The line height of headings, unitless.")
    scale: TypeScale = Field(description="The font sizes.")


class ThemeShape(_TokenModel):
    """Corners, buttons and shadows."""

    radius_small: float = Field(
        ge=0, le=5, description="The corner radius of buttons, inputs and badges, in rem."
    )
    radius_large: float = Field(
        ge=0, le=5, description="The corner radius of cards and images, in rem."
    )
    button_style: ButtonStyle = Field(
        description="solid: a primary fill; outline: a primary border and primary text; "
        "pill: a primary fill with fully rounded ends."
    )
    shadow: Shadow = Field(description="none, or a soft shadow under cards.")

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


class ThemeTokens(_TokenModel):
    """Every token one theme defines."""

    colours: ThemeColours = Field(description="The colour roles.")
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
