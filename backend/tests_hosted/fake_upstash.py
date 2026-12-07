"""An in-process stand-in for the Upstash Redis REST /pipeline endpoint (INCRBY, EXPIRE, MGET, SET EX)."""

import json

import httpx


class FakeUpstash:
    def __init__(self, clock):
        self.clock = clock
        self.data: dict[str, int] = {}
        self.expiry: dict[str, float] = {}
        self.ttl_set: dict[str, int] = {}
        self.commands: list[list] = []
        self.fail: str | None = None  # None | "timeout" | "500"
        self.auth: list[str] = []

    def _alive(self, k):
        if k in self.expiry and self.clock() >= self.expiry[k]:
            self.data.pop(k, None)
            self.expiry.pop(k, None)
        return k in self.data

    def handler(self, request: httpx.Request) -> httpx.Response:
        if self.fail == "timeout":
            raise httpx.ReadTimeout("simulated", request=request)
        if self.fail == "500":
            return httpx.Response(500, json={"error": "down"})
        assert request.url.path.endswith("/pipeline")
        self.auth.append(request.headers.get("authorization", ""))
        out = []
        for cmd in json.loads(request.content):
            self.commands.append(cmd)
            op = cmd[0].upper()
            if op == "INCRBY":
                k, a = cmd[1], int(cmd[2])
                v = (self.data[k] if self._alive(k) else 0) + a
                self.data[k] = v
                out.append({"result": v})
            elif op == "EXPIRE":
                k, ttl = cmd[1], int(cmd[2])
                if self._alive(k):
                    self.expiry[k] = self.clock() + ttl
                    self.ttl_set[k] = ttl
                out.append({"result": 1})
            elif op == "MGET":
                out.append({"result": [str(self.data[k]) if self._alive(k) else None for k in cmd[1:]]})
            elif op == "SET":
                k, v = cmd[1], int(cmd[2])
                assert cmd[3] == "EX"
                self.data[k] = v
                self.expiry[k] = self.clock() + int(cmd[4])
                self.ttl_set[k] = int(cmd[4])
                out.append({"result": "OK"})
            else:
                out.append({"error": f"ERR unsupported {op}"})
        return httpx.Response(200, json=out)

    def client(self) -> httpx.Client:
        return httpx.Client(transport=httpx.MockTransport(self.handler))
