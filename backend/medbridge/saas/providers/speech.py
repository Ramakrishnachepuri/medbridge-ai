"""Service 3, speech: streaming ``SpeechToText`` and ``TextToSpeech`` interfaces (D31; requirement 6.7).

The voice assistant (P5.V) talks to these, not to a browser API, so a server or commercial engine can replace
browser speech by configuration. Languages: en, te, hi.

Streaming shape: ``open_stream(lang)`` returns a stream; ``push(chunk)`` returns events as they come (``partial``
then ``final`` text, ``end_of_speech``), ``end()`` flushes, ``cancel()`` is barge-in (the person talks over the
spoken answer: stop at once, nothing more is emitted). A language switch is a new stream in the new language.
``TextToSpeech.speak(text, lang)`` yields audio chunks, or raises RunsOnDevice with a directive for the phone.

Adapters:
* ``browser`` (both, default)  working on the device: Web Speech API and the device's voices; the server answers
  with a directive and never receives audio. Chrome sends audio to Google for recognition; Telugu and Hindi voices
  depend on the device (documented limits).
* ``mock`` (both)              mock: replays recorded synthetic transcripts (tests)
* ``sarvam``, ``deepgram``, ``google``, ``azure``: needs paid activation (code), disabled stubs
"""

from __future__ import annotations

from collections.abc import Iterator
from dataclasses import dataclass, field
from typing import Protocol

from .base import NotActivated, ProviderError, RunsOnDevice

LANGS = ("en", "te", "hi")
BCP47 = {"en": "en-IN", "te": "te-IN", "hi": "hi-IN"}


@dataclass(frozen=True)
class SttEvent:
    kind: str  # partial | final | end_of_speech
    text: str = ""
    lang: str = ""


class SttStream(Protocol):
    def push(self, chunk: bytes) -> list[SttEvent]: ...
    def end(self) -> list[SttEvent]: ...
    def cancel(self) -> None: ...


class SpeechToText(Protocol):
    name: str

    def open_stream(self, lang: str, sample_rate: int = 16000) -> SttStream: ...


class TextToSpeech(Protocol):
    name: str

    def speak(self, text: str, lang: str, voice: str | None = None) -> Iterator[bytes]: ...


def _lang(lang: str) -> str:
    if lang not in LANGS:
        raise ProviderError("unsupported_language")
    return lang


class BrowserSpeech:
    """Runs on the phone. The server's answer is the directive the phone's voice module follows."""

    name = "browser"

    def open_stream(self, lang: str, sample_rate: int = 16000) -> SttStream:
        raise RunsOnDevice("browser", {"engine": "web_speech", "lang": BCP47[_lang(lang)], "interim_results": True})

    def speak(self, text: str, lang: str, voice: str | None = None) -> Iterator[bytes]:
        raise RunsOnDevice("browser", {"engine": "speech_synthesis", "lang": BCP47[_lang(lang)], "voice": voice or ""})


# Recorded synthetic transcripts: one chunk of "audio" per word (the mock treats each pushed chunk as one word).
RECORDED = {
    "en": "I have had a mild headache since yesterday evening",
    "te": "నాకు నిన్న సాయంత్రం నుండి తలనొప్పి ఉంది",
    "hi": "मुझे कल शाम से हल्का सिरदर्द है",
}


@dataclass
class MockStream:
    lang: str
    words: list[str] = field(default_factory=list)
    closed: bool = False

    def push(self, chunk: bytes) -> list[SttEvent]:
        if self.closed:
            return []
        if chunk == b"":  # silence: end of speech
            return self._final()
        self.words.append(chunk.decode("utf-8"))
        return [SttEvent("partial", " ".join(self.words), self.lang)]

    def _final(self) -> list[SttEvent]:
        self.closed = True
        out = [SttEvent("final", " ".join(self.words), self.lang)] if self.words else []
        return out + [SttEvent("end_of_speech", "", self.lang)]

    def end(self) -> list[SttEvent]:
        return [] if self.closed else self._final()

    def cancel(self) -> None:
        self.closed = True
        self.words.clear()


class MockSpeech:
    name = "mock"

    def open_stream(self, lang: str, sample_rate: int = 16000) -> SttStream:
        return MockStream(_lang(lang))

    def speak(self, text: str, lang: str, voice: str | None = None) -> Iterator[bytes]:
        _lang(lang)
        if not text or len(text) > 4000:
            raise ProviderError("bad_text")
        data = text.encode("utf-8")
        for i in range(0, len(data), 1024):
            yield b"MOCKPCM" + data[i : i + 1024]


class StubSpeech:
    def __init__(self, name: str):
        self.name = name

    def open_stream(self, lang: str, sample_rate: int = 16000) -> SttStream:
        raise NotActivated(self.name)

    def speak(self, text: str, lang: str, voice: str | None = None) -> Iterator[bytes]:
        raise NotActivated(self.name)


def make(name: str, env: str):
    if name == "browser":
        return BrowserSpeech()
    if name == "mock":
        return MockSpeech()
    return StubSpeech(name)
