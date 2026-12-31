"""Claims: wording the AI must never put on a site, because no intake fact backs it.

The honesty rules name six kinds: reviews, statistics, years in business,
licences and insurance, awards, and guarantees. The intake has no field for
any of them, so `apply_words` refuses each outright (`text.claim`).

`CLAIM_PATTERNS` holds the wording as data, and `claim_kinds` says which kinds
a text makes. A word that is also ordinary, such as "best", "bonded" or
"review", is matched only inside a claiming phrase.

This is a net for the usual wording, not proof that a text is honest. Its
measured limits are in `docs/reference/site-profiles.md`.
"""

import re
import unicodedata
from dataclasses import dataclass
from typing import Final, Literal, get_args

ClaimKind = Literal["review", "statistic", "years", "licence", "award", "guarantee"]
"""The kinds of claim, in the order they are listed."""


@dataclass(frozen=True)
class ClaimPattern:
    """One family of wording that makes a claim.

    Attributes:
        kind: The kind of claim it makes.
        name: What the family is, in a few words. Unique within its kind.
        example: A text it matches.
        regex: Matches the text as `claim_kinds` folds it, ignoring case. On
            its own it would miss a curly quote or a full-width digit.
    """

    kind: ClaimKind
    name: str
    example: str
    regex: re.Pattern[str]


def _claim(kind: ClaimKind, name: str, example: str, *phrases: str) -> ClaimPattern:
    return ClaimPattern(kind, name, example, re.compile("|".join(phrases), re.IGNORECASE))


# Word lists the patterns share. The text they meet is folded: straight quotes,
# plain hyphens and single spaces.

_FEW: Final = (
    r"(?:(?!(?:minutes|hours|days|weeks|months|for|at|to|in|on|with|from|by|or)\b)[a-z'-]+ ){0,2}"
)
"""Up to two words in between: never a length of time, or a word that starts a new phrase."""

_SMALL: Final = "two|three|four|five|six|seven|eight|nine"
_TENS: Final = (
    "ten|eleven|twelve|(?:thir|four|fif|six|seven|eigh|nine)teen"
    f"|(?:twen|thir|for|fif|six|seven|eigh|nine)ty(?:[- ](?:one|{_SMALL}))?"
)
_TEN_UP: Final = rf"(?:\d{{2,}}|{_TENS})"
_NUMBER: Final = rf"(?:\d[\d,.]{{0,11}}|{_TENS}|{_SMALL})"
_HUNDREDS: Final = (
    rf"(?:\d{{1,3}}(?:,\d{{3}})+|\d{{3,}}|\d+ ?k"
    rf"|(?:(?:an?|one|{_SMALL}|{_TENS}|several|many) )?(?:hundred|thousand|million|dozen)s?)"
)
_QUANTIFIED: Final = (
    rf"(?:{_NUMBER} ?\+|(?:over|more than|nearly|almost|upwards of) {_NUMBER}|{_HUNDREDS}\+?)"
)
"""An amount said to impress: `500+`, `over 40`, `thousands`."""

_CUSTOMERS: Final = (
    "(?:customers?|clients?|homeowners|households|families|patients|students|locals|businesses)"
)
_JOBS: Final = (
    "(?:jobs|projects|homes|houses|properties|repairs|installs|installations|lawns|gardens"
    "|roofs|boilers|drains|kitchens|bathrooms|callouts|call-outs)"
)
_CREW: Final = (
    "(?:staff|employees|technicians|engineers|fitters|plumbers|electricians|roofers|gardeners"
    "|cleaners|stylists|barbers|therapists|trainers|chefs|mechanics|tutors|groomers|experts"
    "|specialists|professionals|vans|trucks)"
)
_TRADE: Final = (
    "(?:plumbers?|plumbing|electricians?|builders?|roofers?|gardeners?|landscapers?|cleaners?"
    "|barbers?|stylists?|salons?|nails|therapists?|dentists?|clinics?|mechanics?|garages?"
    "|restaurants?|cafes?|bakery|chefs?|gyms?|trainers?|tutors?|groomers?|shops?|studios?"
    "|teams?|company|companies|business|businesses|firms?|crews?)"
)
_LONG: Final = "(?:years?|yrs?|decades?|generations?)"
_SEVERAL: Final = rf"(?:{_NUMBER}|several|many)"
_YEAR: Final = r"(?:19|20)\d\ds?\b"
_BEST: Final = (
    "(?:best|finest|friendliest|cleanest|fastest|quickest|cheapest|greatest|freshest|tastiest"
    "|sharpest|tidiest|leading|premier"
    "|most (?:trusted|loved|reliable|experienced|recommended|respected|skilled))"
)
_LIKED: Final = f"(?:{_BEST}|favou?rite)"
_SEASONS: Final = (
    "(?:spring|summer|autumn|fall|winter|january|february|march|april|may|june|july|august"
    "|september|october|november|december)"
)
_PLACE: Final = (
    rf"(?:(?!{_SEASONS}\b)(?-i:[A-Z])[a-z]"
    "|(?:the )?(?:town|city|state|county|country|world|area|region|valley|neighbou?rhood"
    "|business|trade|industry|class|lawn care)\\b)"
)
"""The start of a place name, which has a capital, or a word for the area or the trade."""

_POSSESSOR: Final = (
    r"\b(?:(?!(?:today|tonight|season|week|month|year|chef|cook|baker|barber|stylist|owner"
    r"|kid|child|children|mum|mom|mother|dad|father|grandma|nan|everyone|everybody|nature|dog|cat"
    r"|pet|guest|it|what|that|this|here|there|who|which|let|where|when|how|he|she|"
    rf"{_SEASONS})'?s)(?-i:[A-Z])[a-z]+(?:'s|s')"
    r"|(?:the )?(?:town|city|state|county|area|region|valley|neighbou?rhood)'s)"
)
"""A place that owns what follows ("Riverside's"), but not "Today's", "The chef's" or "It's"."""


CLAIM_PATTERNS: Final = (
    # Reviews, testimonials and praise
    _claim(
        "review",
        "reviews",
        "Read our reviews",
        r"(?<!medication )(?<!health )(?<!progress )(?<!annual )\breviews\b"
        r"(?! (?:your|the|each|every)\b)",
        r"\b(?:great|rave|glowing|excellent|google|yelp|facebook|customer|client|star|top) "
        r"review\b",
    ),
    _claim("review", "testimonials", "Client testimonials", r"\btestimonials?\b"),
    _claim(
        "review",
        "stars",
        "Five-star service",
        r"\b(?:[1-5](?:\.\d+)?|one|two|three|four|five)[ -]?\+?[ -]?stars?\b(?! jumps?)",
        "\u2605",
    ),
    _claim(
        "review",
        "a score",
        "4.8 out of 5",
        r"(?<![\d/.])(?:[0-5]\.\d+|5) ?/ ?5\b",
        r"\b10 ?/ ?10\b",
        r"\b(?:[0-5](?:\.\d+)?|five) out of (?:5|five)\b",
    ),
    _claim(
        "review",
        "rated",
        "Highly rated locally",
        r"\b(?:top|highly|best|highest|well)[ -]rated\b",
        r"\brated (?:excellent|outstanding|the|by|as|top|number)\b",
        r"\brat(?:ed|ings?) (?:[a-z]+ )?[0-5](?:\.\d+)?(?=$|[ ,!?](?!minutes|hours|amps?|to))",
        r"\b[0-5]\.\d (?:[a-z]+ )?rating\b",
        r"\b(?:google|yelp|customer|average|a\+) ratings?\b",
    ),
    _claim(
        "review",
        "customers say",
        "See what our customers say",
        r"\b(?:customers|clients|guests|patients|neighbou?rs|locals|homeowners|families|regulars"
        r"|people) (?:all |always |often |really )?(?:say|love|rave|adore|trust|swear|rate"
        r"|recommend)\b",
        rf"(?<!love to )(?<!like to )\bhear (?:it )?(?:from|what) "
        rf"(?:our |happy |past |other |the )?(?:{_CUSTOMERS}|people we|neighbou?rs)\b",
        rf"\bask (?:our (?:{_CUSTOMERS}|regulars)|your neighbou?rs"
        r"|any(?:one|body) (?:in (?-i:[A-Z])|who|around))",
    ),
    _claim(
        "review",
        "word of mouth",
        "Known by word of mouth",
        r"\bword[ -]of[ -]mouth\b",
        r"\bour word for it\b",
        r"\b(?:customers|clients|guests|regulars|families|people|they) (?:[a-z]+ )?"
        r"keep coming back\b",
        r"\bkeeps? (?:them|you|people|customers|clients) coming back\b",
    ),
    _claim(
        "review",
        "trusted by",
        "Trusted by local families",
        r"\b(?:trusted|loved|praised) by (?!the manufacturer|your?\b)",
        rf"\b(?:recommended|chosen|preferred) by (?:[a-z']+ ){{0,2}}(?:{_CUSTOMERS}|neighbou?rs)\b",
        r"(?<!is )(?<!are )(?<!booking )(?<!test )\bhighly recommended\b",
        r"\b(?:we are|we're|come|comes) highly recommended\b",
    ),
    _claim(
        "review",
        "happy customers",
        "Join our happy customers",
        rf"\b(?:happy|satisfied|delighted|thrilled) (?:[a-z]+ )?(?:{_CUSTOMERS}|guests|diners)\b",
    ),
    _claim(
        "review",
        "quoted praise",
        '"They fixed it the same day"',
        r'"[^" ]+(?: [^" ]+){3,}"',
        r"(?<!\w)'(?!til\b|n\b|em\b|\d)[^' ]+(?: (?:[^' ]|(?<=\w)'(?=\w))+){3,}'(?!\w)",
    ),
    _claim(
        "review",
        "signed praise",
        "Lovely work - Jane D.",
        r"(?:^|[ .!?])- ?(?-i:[A-Z])[a-z]+ (?-i:[A-Z])\.(?=$|[ ,])",
    ),
    # Statistics and counts
    _claim(
        "statistic",
        "a percentage",
        "98% of customers return",
        r"\d ?%",
        r"\bper ?cent\b",
    ),
    _claim(
        "statistic",
        "customers or jobs counted",
        "500+ jobs done",
        rf"(?<!up to )(?<!for )\b{_QUANTIFIED} (?:of )?{_FEW}(?:{_CUSTOMERS}|{_JOBS})\b"
        r"(?! or (?:more|fewer))",
        rf"\b{_QUANTIFIED} (?:of )?{_FEW}(?:guests|diners|meals|dogs|pets|haircuts|cuts"
        r"|treatments|visits|appointments|weddings) (?:served|fed|welcomed|groomed|walked|done"
        r"|given|and counting)\b",
    ),
    _claim(
        "statistic",
        "customers or jobs served",
        "Helping 40 families a month",
        rf"\b(?:helping|helped|serving|served|completed|finished|fitted|mended|cleaned) {_TEN_UP} "
        rf"{_FEW}(?:{_CUSTOMERS}|{_JOBS})\b",
        rf"\b{_TEN_UP} {_FEW}(?:{_CUSTOMERS}|{_JOBS}) (?:served|helped|done|completed|finished"
        r"|cleaned|mown|fitted|and counting|a (?:day|week|month|year))\b",
    ),
    _claim(
        "statistic",
        "a proportion",
        "Nine out of ten come back",
        rf"(?<![\d.])(?<!pick )(?<!choose )(?<!any )\b(?:\d+|one|{_SMALL})"
        r" (?:out of (?:every )?(?:10|100|ten|a hundred|[2-4]|two|three|four)"
        r"|in (?:every )?(?:10|ten|[2-5]|two|three|four|five))\b"
        r"(?! (?:minutes|mins|hours|days|weeks|months|sizes|colou?rs))",
        rf"\b(?:half|a third|a quarter|(?:two|three)[ -](?:thirds|quarters)|the majority) of "
        rf"our (?:{_CUSTOMERS}|{_JOBS}|guests|work|bookings)\b",
    ),
    _claim(
        "statistic",
        "staff or vehicles counted",
        "Two vans, two plumbers",
        rf"\b(?:team|staff|crew|fleet) of (?:over |more than )?{_NUMBER}\b",
        rf"(?<!up to )(?<!for )(?<!your )\b(?!1 ){_NUMBER}\+? {_FEW}{_CREW}\b",
    ),
    # Years in business
    _claim(
        "years",
        "years counted",
        "Over 20 years of experience",
        rf"\b{_NUMBER} ?\+ ?{_LONG}\b",
        rf"\b{_SEVERAL} (?:full |long |good |more )?{_LONG}'?s? (?:of (?!age)|in |on the |strong\b"
        r"|serving|doing|experience|and counting|combined|[a-z]+ing\b)",
        r"(?<!valid )(?<!good )(?<!lasts )(?<!last )(?<!keeps )\b(?:for|with|some|been) "
        rf"(?:over |more than |nearly |almost |about )?{_SEVERAL} (?:full |long |good )?{_LONG}\b"
        r"(?! (?:old|of age|or more|since your|and (?:up|over|under)))",
        r"\b(?:a|half a|over a|a quarter of a) (?:decade|century)\b",
    ),
    _claim(
        "years",
        "years uncounted",
        "Decades of experience",
        r"\b(?:for|over|many|with|through|combined) (?:the )?"
        r"(?:years|decades|generations)\b(?! \d)",
        r"\b(?:years|decades|generations|centuries) (?:of|in|serving|doing) (?!age\b)",
        r"\blifetime (?:in|of (?:experience|work|service|[a-z]+ing))\b",
        r"\bbeen (?:around|here|at it|at this|doing this|going) "
        r"(?:since|(?:for )?(?:a long|ages)|for (?:years|decades))\b",
    ),
    _claim(
        "years",
        "since a year",
        "Since 2009",
        r"\b(?:since|est\.?|estd\.?|established|founded|opened|started|began|launched|trading"
        r"|serving|family-run)(?: (?:in|back|way|from|our|doors|the|business|up|here|locally|you"
        rf"|since)){{0,4}} ?{_YEAR}(?! ?(?:season|menu|bookings))",
    ),
    _claim(
        "years",
        "founded",
        "Founded by two brothers",
        r"\bfounded (?:by|on|in|as|when|over)\b",
        r"\b(?:long|well|old)[- ]established\b(?! (?:lawn|plant|tree|hedge|garden|shrub|bed)s?)",
    ),
    _claim(
        "years",
        "in business",
        "Still in business today",
        r"\bin (?:business|the trade)\b(?! (?:hours|days|class|parks?|districts?|attire|dress))",
    ),
    _claim(
        "years",
        "a numbered generation or year",
        "A third-generation plumber",
        r"\b(?:second|third|fourth|fifth|\d(?:nd|rd|th))[ -]generation\b",
        r"\bour (?:\d+(?:st|nd|rd|th)|[a-z]+(?:th|first|second|third)) "
        r"(?:year|decade|anniversary)\b",
    ),
    # Licences, qualifications and insurance
    _claim("licence", "licensed", "Licensed plumbers", r"\blicen[cs]ed\b"),
    _claim(
        "licence",
        "a licence held",
        "State licence held",
        r"\b(?:our|we have|we hold|holds?|holding) (?:an? |the |all )?"
        r"(?!your|my)(?:[a-z']+ ){0,2}licen[cs]es?\b",
        r"\blicen[cs]es? (?:held|no\b|number|#)",
        r"\blic\.? ?(?:no\.?|number|#)",
    ),
    _claim(
        "licence",
        "certified or accredited",
        "Certified technicians",
        r"\b(?:certified|accredited|certificated|chartered|accreditations?|certifications?)\b",
        r"\b(?:we have|we hold|holds?|our) (?:an? )?(?!gift)(?:[a-z]+ )?certificates?\b",
    ),
    _claim(
        "licence",
        "approved or backed",
        "Manufacturer-approved fitters",
        r"\b(?!(?:kid|child|dog|cat|pet|puppy|mum|mom|dad|chef|owner)-)[a-z]+-approved\b",
        r"\bapproved (?:installer|contractor|dealer|supplier|fitter|engineer|trader|partner)s?\b",
        r"\b(?:insurance|insurer|manufacturer|government|council|city|state|industry)[ -]"
        r"(?:backed|approved)\b",
    ),
    _claim(
        "licence",
        "qualified",
        "Fully qualified team",
        r"\bqualified\b",
        r"\b(?:our|full|trade|professional|recogni[sz]ed) qualifications\b",
    ),
    _claim(
        "licence",
        "trained",
        "Factory-trained fitters",
        r"\b(?:fully|highly|factory|professionally|expertly|manufacturer)[ -]trained\b",
        r"\btrained to (?:the |a )?(?:highest|high|national|industry|professional)\b",
    ),
    _claim(
        "licence",
        "registered",
        "Registered with the city",
        r"\b(?:gas|fully|state|city|council|government|nationally|professionally|officially)[ -]"
        r"registered\b",
        r"\bregistered (?:with|by|as) (?!you|us\b|me\b)",
        rf"\bregistered (?:[a-z]+ )?(?:{_TRADE}|{_CREW}|nurses?|dietitians?|providers?|members?)\b",
        rf"\b(?:we are|we're|{_CREW} are|team is) (?:all )?registered\b",
    ),
    _claim(
        "licence",
        "a scheme or trade body",
        "Members of the plumbing guild",
        r"\bmembers? of (?:the|an?) (?:[a-z-]+ ){0,3}(?:guild|association|federation|institute"
        r"|institution|society|chamber|academy|board)\b",
        r"\b(?:gas safe (?!check)|gas safe$|niceic|napit|trustmark|checkatrade|bbb"
        r"|better business bureau)",
    ),
    _claim(
        "licence",
        "vetted",
        "Background-checked staff",
        r"\b(?:background|police|dbs|crb)[ -]checked\b",
        r"\bvetted\b",
    ),
    _claim("licence", "insured", "Fully insured", r"\binsured\b"),
    _claim(
        "licence",
        "insurance held",
        "Public liability insurance",
        r"\b(?:full|liability|indemnity|public liability) (?:[a-z]+ )?insurance\b",
        r"\bliability cover\b",
        r"\b(?:we|staff|team|they) (?:all )?(?:have|hold|carry) "
        r"(?!pet|health|dental)(?:[a-z]+ )?insurance\b",
        r"\b(?:we are|we're|fully|work is) covered by (?!your)(?:[a-z]+ )?insurance\b",
        r"\bour (?:[a-z]+ )?insurance (?:covers|policy)\b",
    ),
    _claim(
        "licence",
        "bonded",
        "We are bonded",
        r"\b(?:we are|we're|(?:staff|team|cleaners) (?:are|is)) (?:all )?(?:fully )?bonded\b",
    ),
    _claim(
        "licence",
        "certified ownership",
        "Veteran-owned",
        r"\b(?:veteran|wom[ae]n|female|minority)[ -]owned\b",
    ),
    # Awards and rankings
    _claim(
        "award",
        "awards",
        "Award-winning cuts",
        r"\bawards?\b(?! (?:nights?|ceremon(?:y|ies)|evenings?|shows?|dinners?|season))",
        r"\b(?:prize|medal)[ -]?winn(?:er|ing)s?\b",
        r"\baccolades?\b",
    ),
    _claim(
        "award",
        "winner",
        "Voted best salon",
        r"\b(?:winners?|finalists?|runners?-up)(?:,| (?:of|at|in|for)\b)",
        r"\b(?:competition|national|regional|state|\d{4}) (?:winner|finalist)s?\b",
        r"\bvoted\b",
        r"\bnominated\b",
        rf"\b{_TRADE} of the year\b",
        r"\bas (?:seen|featured) (?:in|on)\b",
    ),
    _claim(
        "award",
        "number one",
        "The number one plumber",
        rf"(?:#|\bno\.?|\bnumber) ?(?:1|one)[ -]{_FEW}(?:{_TRADE}|choice|rated)\b",
        rf"(?:#|\bno\.?|\bnumber) ?(?:1|one) (?:in|for) {_PLACE}",
        rf"{_POSSESSOR} (?:#|no\.?|number) ?(?:1|one)\b",
    ),
    _claim(
        "award",
        "best in a place",
        "Best in Riverside",
        rf"\b{_LIKED} {_FEW}(?:in|across|this side of) {_PLACE}",
        rf"\b{_BEST} [a-z]+ (?:around(?=$|[.,!?])|in town\b|for miles)",
        rf"{_POSSESSOR} (?:own )?(?:very )?{_BEST}\b",
        rf"{_POSSESSOR} (?:own )?(?:favou?rite|top)(?=$|[.,!?]| {_FEW}(?:{_TRADE}|choice)\b)",
    ),
    _claim(
        "award",
        "the best business",
        "The best plumbers",
        rf"\b(?:the|your|a|an) (?:very )?(?<!your )(?:{_BEST}|top) {_FEW}{_TRADE}\b",
        rf"\b(?:the|a) (?:[a-z]+ )?favou?rite {_FEW}{_TRADE}\b",
        r"\b(?:are|is|we're|be|as|simply) (?:simply )?the best(?=$|[.,!?])",
        r"\b(?:the|a) (?:top|first|number one) (?:choice|pick) (?:for|in)\b",
    ),
    _claim(
        "award",
        "leading or unbeaten",
        "A leading local firm",
        r"\b(?:a|the|market|industry)[ -]leading\b(?! (?:to|from|into|up|edge))",
        r"\bmost trusted\b",
        r"\b(?:second to none|unrivall?ed|unmatched|unbeatable)\b",
        r"\b(?:nobody|no one) does it better\b",
        r"\branked\b",
        r"\brecogni[sz]ed (?:as|by|for)\b",
    ),
    # Guarantees and warranties
    _claim(
        "guarantee",
        "guarantee",
        "Work guaranteed",
        r"\bguarant(?:ee|ees|eed|eeing|y)\b",
    ),
    _claim("guarantee", "warranty", "12-month warranty", r"\bwarrant(?:y|ies|ied)\b"),
    _claim(
        "guarantee",
        "money back",
        "Or your money back",
        r"\bmoney[ -]?back\b",
        r"\brefund(?:ed)? if (?!(?:you|i) (?:cancel|change|can't|cannot|need|call|tell)"
        r"|we (?:cancel|have))",
        r"\bor (?:we|you|your|get)\b[a-z' ]{0,24}\brefund",
        r"\b(?:beat|match) any (?:[a-z]+ )?(?:quote|price)\b",
    ),
    _claim(
        "guarantee",
        "promise",
        "We promise a tidy job",
        r"\b(?:we|i) promise\b",
        r"\bour (?:[\w-]+ )?promise\b",
        r"\bpromise you\b",
    ),
    _claim(
        "guarantee",
        "free or put right",
        "Fixed right or it's free",
        r"\bor (?:it|the [a-z]+|your [a-z]+)(?:'s| is) (?:free|on us)\b",
        r"\b(?:free|no charge) (?:[a-z-]+ ){0,2}if (?:we|it|you(?:'re| are) (?:not (?:[a-z]+ )?"
        r"(?:happy|satisfied)|unhappy)|(?:the|a|your) [a-z]+ (?:returns?|fails?|comes? back))\b",
        r"\b(?:not (?:[a-z]+ )?(?:happy|satisfied|right)|unhappy|isn't right)\b.{0,50}"
        r"\b(?:free|no charge|refund|right|redo|again|back|pay)\b",
        r"\bwe(?:'ll| will) (?:put|make|set) (?:it|things|that) right\b",
        r"\b(?:won't|don't|not|never) [a-z' ]{0,30}until you(?:'re| are) (?:[a-z]+ )?"
        r"(?:satisfied|happy|delighted)\b",
        r"\byou (?:don't|do not|won't|will not) pay(?=$|[.,!?]| a (?:cent|penny)\b| unless\b)",
        r"\bno fix,? no (?:fee|pay|charge)\b",
        r"\brisk[ -]free\b",
    ),
    _claim(
        "guarantee",
        "stand behind",
        "We stand behind our work",
        r"\bstands? (?:behind (?:our|the|every|all)|by (?:our|every|all))\b",
    ),
)
"""Wording that makes a claim. Each refuses even a true one: the AI can't know it is."""

_PLAIN: Final = str.maketrans(
    {
        "\u2018": "'",
        "\u2019": "'",
        "\u201b": "'",
        "\u201c": '"',
        "\u201d": '"',
        "\u201e": '"',
        "\u201f": '"',
        "\u00ab": '"',
        "\u00bb": '"',
        "\u2b50": "\u2605",
        "_": " ",
        "*": " ",
    }
)
"""Straight quotes, one star, and no Markdown emphasis."""


def claim_kinds(text: str) -> tuple[ClaimKind, ...]:
    """Say which kinds of claim a text makes.

    The text is read in a plain form, so an accent, a full-width digit, a
    curly quote, a long dash, emphasis or a line break doesn't hide a claim.
    Look-alike letters from another alphabet still do.

    Args:
        text: Any text. It is not changed.

    Returns:
        Each kind once, in `ClaimKind` order. Empty when no pattern matches,
        which doesn't prove the text is true.
    """
    folded = _folded(text)
    found = {pattern.kind for pattern in CLAIM_PATTERNS if pattern.regex.search(folded)}
    return tuple(kind for kind in get_args(ClaimKind) if kind in found)


def _folded(text: str) -> str:
    letters = "".join(
        "-" if unicodedata.category(char) == "Pd" else char
        for char in unicodedata.normalize("NFKD", text)
        if not unicodedata.category(char).startswith("M")
    )
    return " ".join(letters.translate(_PLAIN).split())
