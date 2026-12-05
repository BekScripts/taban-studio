"""Pages: an ordered list, each with its own ordered sections."""

from pydantic import Field

from solise_domain.site_file._base import SiteModel
from solise_domain.site_file._types import Label, PageSlug, SeoDescription, Slug, Title
from solise_domain.site_file.sections import Section


class Seo(SiteModel):
    """What search engines and link previews show for a page."""

    title: Title = Field(description="The page title, at most 60 characters.")
    description: SeoDescription = Field(description="The page summary, at most 160 characters.")
    image_id: Slug | None = Field(default=None, description="An image asset used in link previews.")


class Page(SiteModel):
    """One page of the site."""

    slug: PageSlug = Field(
        description="The page's path: empty for the home page, e.g. 'services' otherwise. "
        "Never a placeholder."
    )
    nav_label: Label = Field(description="The page's name in the navigation.")
    seo: Seo = Field(description="Search and link-preview fields.")
    sections: list[Section] = Field(min_length=1, description="The page's sections, in order.")
