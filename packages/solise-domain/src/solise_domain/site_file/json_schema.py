"""The site file's JSON Schema, the contract the TypeScript side is generated from."""

from typing import override

from pydantic.json_schema import GenerateJsonSchema

from solise_domain.site_file.site import SiteFile

JSON_SCHEMA_DIALECT = "https://json-schema.org/draft/2020-12/schema"


class _SiteFileSchemaGenerator(GenerateJsonSchema):
    """Pydantic's generator, minus a `title` on every field.

    Field titles ("Heading", "Media Id") add nothing to the descriptions, and
    json-schema-to-typescript turns each one into a separate named type. Model
    titles stay: they become the TypeScript interface names.
    """

    @override
    def field_title_should_be_set(self, schema: object) -> bool:
        # `object` widens Pydantic's private CoreSchemaOrField parameter type,
        # which is a valid override and avoids importing from pydantic._internal.
        return False


def site_file_json_schema() -> dict[str, object]:
    """Return the site file's JSON Schema (draft 2020-12) as a dict.

    Returns:
        The schema, with `$schema` naming the dialect. Rules that span fields
        (unique ids, media references, the home page, the booking URL) are
        enforced by `parse_site_file` only; JSON Schema cannot express them.
    """
    schema = SiteFile.model_json_schema(schema_generator=_SiteFileSchemaGenerator)
    return {"$schema": JSON_SCHEMA_DIALECT, **schema}
