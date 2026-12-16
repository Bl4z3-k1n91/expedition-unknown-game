#!/usr/bin/env python3
"""ARENA client for RAGtron Rebuild the Memory. Requires only Python 3.10+."""

import argparse
import getpass
import io
import json
from pathlib import Path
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


def pull():
    if STARTER.exists():
        raise ValueError("r1 already exists. Move it aside before downloading another starter.")
    data = arena_request(connection(), "starter", binary=True)
    with ZipFile(io.BytesIO(data)) as archive:
        files = archive.infolist()
        if len(files) != len(KIT_FILES) or {item.filename for item in files} != KIT_FILES:
            raise ValueError("ARENA returned an unexpected starter layout.")
        if sum(item.file_size for item in files) > 24 * 1024 * 1024:
            raise ValueError("Unpacked starter exceeds the size limit.")
        contents = {item.filename: archive.read(item) for item in files}
    with TemporaryDirectory(prefix=".ragtron-pull-", dir=STARTER.parent) as directory:
        staging = Path(directory)
        for name, content in contents.items():
            (staging / name).write_bytes(content)
        staging.rename(STARTER)
    print("Starter downloaded to r1. Edit r1/config.yaml and run arena run r1.")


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


def status():
    session = connection()
    fields = {"submissionId": session["latest"]} if session.get("latest") else {}
    result = arena_request(session, "receipt", **fields)
    if not result["submission"]:
        print("No official submission recorded for this team in Round 1.")
        return
    receipt = result["submission"]
    print(f"Submission {receipt['id']}: {receipt['status']}. Round {result['roundStatus']}.")
    if result.get("score") is not None:
        print(f"Official score: {result['score']['points']:.2f}/15 ({result['score']['hits']}/{result['score']['total']} retrieved).")
    elif result["roundStatus"] != "published":
        print("Official results pending.")
    else:
        print("No official score was published for this team.")


def r2_request(action, **fields):
    return arena_request(connection(), action, **fields)


def r2_pull():
    target = Path("r2")
    if target.exists():
        raise ValueError("r2 already exists. Move it aside before downloading another starter.")
    data = r2_request("r2Starter", binary=True)
    with ZipFile(io.BytesIO(data)) as archive:
        archive.extractall(target)
    print("Round 2 starter downloaded to r2. Run python r2/run_public_tests.py.")


def r2_hint(args):
    result = r2_request("r2Hint", bugId=args.bug, requestId=str(uuid4()))
    print(f"Hint for {result['bugId']} (-{result['penalty']} raw points): {result['hint']}")


def r2_status():
    result = r2_request("r2Receipt")
    print(f"Round 2: {result['roundStatus']}.")
    if result["submission"]: print(f"Latest submission: {result['submission']['id']} ({result['submission']['status']}).")


def r2_submit(args):
    import mimetypes
    boundary = "----arena" + uuid4().hex
    session = connection(); archive = Path("r2-submission.zip")
    if not archive.is_file(): raise ValueError("Create r2-submission.zip containing kit-manifest.json and pipeline/ first.")
    fields = {"room":session["room"],"player":session["player"],"teamToken":session["teamToken"],"submissionId":str(uuid4()),"kind":args.kind}
    body = b"".join([f"--{boundary}\r\nContent-Disposition: form-data; name=\"{k}\"\r\n\r\n{v}\r\n".encode() for k,v in fields.items()])
    body += f"--{boundary}\r\nContent-Disposition: form-data; name=\"archive\"; filename=\"r2-submission.zip\"\r\nContent-Type: application/zip\r\n\r\n".encode()+archive.read_bytes()+f"\r\n--{boundary}--\r\n".encode()
    request_obj=Request(session["server"]+"/api/ragtron-r2",data=body,headers={"Content-Type":f"multipart/form-data; boundary={boundary}"})
    try:
        with urlopen(request_obj,timeout=60) as response: result=json.load(response)
    except HTTPError as error: raise ValueError(json.loads(error.read().decode()).get("error","Round 2 upload failed.")) from error
    print(f"Round 2 {args.kind} {result['id']}: {result['status']}.")


def doctor(args):
    message = f"Python {sys.version.split()[0]} - ARENA client ready"
    if args.server:
        server = args.server.rstrip("/")
        host = urlsplit(server)
        if host.scheme not in {"http", "https"} or not host.hostname or host.username or host.query or host.fragment or host.path not in {"", "/"}:
            raise ValueError("Provide the base ARENA URL, for example http://localhost:3000.")
        health = request(server, "/api/health", {})
        if not health.get("ok"):
            raise ValueError("ARENA health check did not succeed.")
        message += f"\\nConnected to {server}"
    print(message)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    login_command = commands.add_parser("login")
    login_command.add_argument("--server", required=True)
    login_command.add_argument("--room", required=True)
    login_command.add_argument("--team", required=True)
    login_command.add_argument("--resume", action="store_true", help="use an existing team token")
    doctor_command = commands.add_parser("doctor")
    doctor_command.add_argument("--server", help="check connectivity to an ARENA server")
    for name in ("pull", "run", "submit", "status"):
        commands.add_parser(name).add_argument("round", choices=["r1", "r2"])
    check_command = commands.add_parser("check"); check_command.add_argument("round", choices=["r2"])
    hint_command = commands.add_parser("hint"); hint_command.add_argument("round", choices=["r2"]); hint_command.add_argument("bug", choices=["stale-index","case-filter","embedding-prefix","token-truncation","invalid-overlap","document-mapping","embedding-normalization","poisoned-document"])
    args = parser.parse_args()
    try:
        if args.command == "login":
            login(args)
        elif args.command == "doctor":
            doctor(args)
        elif args.command == "pull" and args.round == "r2": r2_pull()
        elif args.command == "run" and args.round == "r2":
            import subprocess; raise SystemExit(subprocess.call([sys.executable, "r2/run_public_tests.py"]))
        elif args.command == "check": args.kind = "check"; r2_submit(args)
        elif args.command == "hint": r2_hint(args)
        elif args.command == "submit" and args.round == "r2": args.kind = "final"; r2_submit(args)
        elif args.command == "status" and args.round == "r2": r2_status()
        else:
            {"pull": pull, "run": practice, "submit": submit, "status": status}[args.command]()
    except (ValueError, OSError, BadZipFile) as error:
        parser.exit(1, f"arena: {error}\n")


if __name__ == "__main__":
    main()
