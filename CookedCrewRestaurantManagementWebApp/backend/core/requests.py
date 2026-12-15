"""Defensive parsing of request bodies."""
from rest_framework.exceptions import ParseError
from rest_framework.parsers import JSONParser


class ObjectJSONParser(JSONParser):
    """Every endpoint expects a JSON object, so reject lists and bare values early."""

    def parse(self, *args, **kwargs):
        data = super().parse(*args, **kwargs)
        if not isinstance(data, dict):
            raise ParseError("Send a JSON object.")
        return data


def record_id(value):
    """A database id from user input, or 0 (matches nothing) if it is not one."""
    text = str(value)
    return int(text) if text.isascii() and text.isdigit() and len(text) < 12 else 0
