#!/usr/bin/env python3
"""ARENA client for RAGtron Rebuild the Memory. Requires only Python 3.10+."""

import argparse
import getpass
import io
import json
from pathlib import Path
import subprocess
import sys
from tempfile import NamedTemporaryFile, TemporaryDirectory
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import Request, urlopen
from uuid import uuid4
from zipfile import BadZipFile, ZipFile


SESSION = Path(".arena/session.json")
STARTER = Path("r1")
KIT_FILES = {"config.yaml", "CHEATSHEET.md", "corpus.jsonl", "practice.jsonl", "retriever.py"}
SABOTAGE_FILES = {"CHEATSHEET.md", "check.py", "pipeline/__init__.py", "pipeline/documents.py", "pipeline/chunks.py", "pipeline/encoding.py"}


def request(server, route, body, *, binary=False):
    http_request = Request(server + route, data=json.dumps(body).encode(), headers={"Content-Type": "application/json"})
    try:
        with urlopen(http_request, timeout=25) as response:
            if binary:
                data = response.read(12 * 1024 * 1024 + 1)
                if len(data) > 12 * 1024 * 1024:
                    raise ValueError("Starter exceeds the download size limit.")
                return data
            return json.load(response)
    except HTTPError as error:
        payload = error.read().decode(errors="replace")
        try:
            message = json.loads(payload)["error"]
        except (ValueError, KeyError, TypeError):
            message = f"Server returned HTTP {error.code}."
        raise ValueError(message) from error
    except URLError as error:
        raise ValueError(f"Cannot connect to ARENA at {server}: {error.reason}") from error


def save_session(session):
    SESSION.parent.mkdir(parents=True, exist_ok=True)
    temporary = None
    try:
        with NamedTemporaryFile(mode="w", encoding="utf-8", dir=SESSION.parent, delete=False) as stream:
            temporary = Path(stream.name)
            json.dump(session, stream)
        temporary.replace(SESSION)
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)


def login(args):
    host = urlsplit(args.server)
    if host.scheme not in {"http", "https"} or not host.hostname or host.username or host.query or host.fragment or host.path not in {"", "/"}:
        raise ValueError("Provide the base ARENA URL, for example http://localhost:3000.")
    server = args.server.rstrip("/")
    lobby = request(server, "/api/room", {"action": "get", "pin": args.room})
    if lobby["room"]["eventId"] != "ragtron":
        raise ValueError("That room is not running RAGtron.")
    token = getpass.getpass("Team token: ") if args.resume else None
    result = request(server, "/api/room", {
        "action": "reconnect" if token else "join", "pin": args.room, "player": args.team, "teamToken": token,
    })
    save_session({"server": server, "room": args.room, "player": args.team, "teamToken": token or result["teamToken"]})
    print(f"Signed in as {args.team} in room {args.room}.")


def connection():
    if not SESSION.is_file():
        raise ValueError("Run arena login first.")
    return json.loads(SESSION.read_text(encoding="utf-8"))


def arena_request(session, action, *, binary=False, **fields):
    identity = {key: session[key] for key in ("room", "player", "teamToken")}
    return request(session["server"], "/api/ragtron", {"action": action, **identity, **fields}, binary=binary)


def pull(round_id):
    destination = Path(round_id)
    expected = KIT_FILES if round_id == "r1" else SABOTAGE_FILES
    if destination.exists():
        raise ValueError(f"{round_id} already exists. Move it aside before downloading another starter.")
    data = arena_request(connection(), "starter", binary=True, round=round_id)
    with ZipFile(io.BytesIO(data)) as archive:
        files = archive.infolist()
        if len(files) != len(expected) or {item.filename for item in files} != expected:
            raise ValueError("ARENA returned an unexpected starter layout.")
        if sum(item.file_size for item in files) > 24 * 1024 * 1024:
            raise ValueError("Unpacked starter exceeds the size limit.")
        contents = {item.filename: archive.read(item) for item in files}
    with TemporaryDirectory(prefix=".ragtron-pull-", dir=destination.parent) as directory:
        staging = Path(directory)
        for name, content in contents.items():
            target = staging / name
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(content)
        staging.rename(destination)
    if round_id == "r1":
        print("Starter downloaded to r1. Edit r1/config.yaml and run arena run r1.")
    else:
        print("Starter downloaded to r2. Run arena check r2 while repairing the pipeline.")


def check_sabotage():
    if not Path("r2/check.py").is_file():
        raise ValueError("Run arena pull r2 first.")
    try:
        completed = subprocess.run([sys.executable, "-B", "check.py"], cwd="r2", timeout=20, check=False)
    except subprocess.TimeoutExpired as error:
        raise ValueError("The Round 2 practice checks exceeded 20 seconds.") from error
    raise SystemExit(completed.returncode)


def starter_engine():
    if not (STARTER / "retriever.py").is_file():
        raise ValueError("Run arena pull r1 first.")
    sys.path.insert(0, str(STARTER.resolve()))
    import retriever
    return retriever


def practice():
    engine = starter_engine()
    config = engine.load_config(STARTER / "config.yaml")
    corpus = engine.read_jsonl(STARTER / "corpus.jsonl")
    result = engine.evaluate(engine.Retriever(corpus, config), engine.read_jsonl(STARTER / "practice.jsonl"))
    print(f"Practice recall@5: {result['hits']}/{result['total']} ({result['hits'] / result['total']:.1%})")


def submit():
    session = connection()
    config = starter_engine().load_config(STARTER / "config.yaml")
    pending = session.get("pending", {})
    if pending.get("config") != config:
        pending = {"id": str(uuid4()), "config": config}
        session["pending"] = pending
        save_session(session)
    result = arena_request(session, "submit", submissionId=pending["id"], config=config)
    session.pop("pending", None)
    session["latest"] = result["id"]
    save_session(session)
    print(f"Submission {result['id']}: {result['status']}. Official scores are released after the round.")


def submit_sabotage():
    session = connection()
    path = Path("r2/pipeline")
    if not path.is_dir():
        raise ValueError("Run arena pull r2 first.")
    sources = {name: (path / name).read_text(encoding="utf-8-sig")
               for name in ("documents.py", "chunks.py", "encoding.py")}
    pending = session.get("pendingR2", {})
    if pending.get("sources") != sources:
        pending = {"id": str(uuid4()), "sources": sources}
        session["pendingR2"] = pending
        save_session(session)
    result = arena_request(session, "submit", round="r2", submissionId=pending["id"], sources=sources)
    session.pop("pendingR2", None)
    session["latestR2"] = result["id"]
    save_session(session)
    print(f"Submission {result['id']}: {result['status']}. Official scores are released after the round.")


def hint(check_id):
    result = arena_request(connection(), "hint", round="r2", check=check_id)
    print(result["hint"])
    print(f"Hint deduction: {result['charged']} points.")


def status(round_id="r1"):
    session = connection()
    fields = {"round": "r2"} if round_id == "r2" else {}
    latest = session.get("latestR2" if round_id == "r2" else "latest")
    if latest:
        fields["submissionId"] = latest
    result = arena_request(session, "receipt", **fields)
    if not result["submission"]:
        print(f"No official submission recorded for this team in Round {round_id[1]}.")
        return
    receipt = result["submission"]
    print(f"Submission {receipt['id']}: {receipt['status']}. Round {result['roundStatus']}.")
    if result.get("score") is not None:
        score = result["score"]
        if round_id == "r2":
            print(f"Official score: {score['points']:.2f}/20 ({score['checksPassed']}/8 checks, {score['hintCost']} raw points deducted).")
        else:
            print(f"Official score: {score['points']:.2f}/15 ({score['hits']}/{score['total']} retrieved).")
    elif result["roundStatus"] != "published":
        print("Official results pending.")
    else:
        print("No official score was published for this team.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    login_command = commands.add_parser("login")
    login_command.add_argument("--server", required=True)
    login_command.add_argument("--room", required=True)
    login_command.add_argument("--team", required=True)
    login_command.add_argument("--resume", action="store_true", help="use an existing team token")
    commands.add_parser("doctor")
    commands.add_parser("pull").add_argument("round", choices=["r1", "r2"])
    commands.add_parser("check").add_argument("round", choices=["r2"])
    commands.add_parser("run").add_argument("round", choices=["r1"])
    for name in ("submit", "status"):
        commands.add_parser(name).add_argument("round", choices=["r1", "r2"])
    hint_command = commands.add_parser("hint")
    hint_command.add_argument("round", choices=["r2"])
    hint_command.add_argument("check_id")
    args = parser.parse_args()
    try:
        if args.command == "login":
            login(args)
        elif args.command == "doctor":
            print(f"Python {sys.version.split()[0]} - ARENA client ready")
        elif args.command == "pull":
            pull(args.round)
        elif args.command == "check":
            check_sabotage()
        elif args.command == "hint":
            hint(args.check_id)
        elif args.command == "status":
            status(args.round)
        elif args.command == "submit":
            (submit if args.round == "r1" else submit_sabotage)()
        else:
            practice()
    except (ValueError, OSError, BadZipFile) as error:
        parser.exit(1, f"arena: {error}\n")


if __name__ == "__main__":
    main()
