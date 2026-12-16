"""Host-side Round 3 grading; Docker never receives hidden labels."""
from __future__ import annotations
import argparse, json, subprocess, tempfile
from pathlib import Path

IMAGE = "ragtron-r3-grader:fixture"
class GradeError(ValueError): pass
def read_jsonl(path): return [json.loads(line) for line in Path(path).read_text(encoding="utf-8").splitlines() if line.strip()]
def unlabeled(cases):
    return "".join(json.dumps({**case,"claims":[{"claimId":c["claimId"],"text":c["text"]} for c in case["claims"]]},separators=(",",":"))+"\n" for case in cases)
def score_predictions(cases, predictions):
    if len(predictions)!=len(cases): raise GradeError("grader did not return every hidden case")
    expected={case["caseId"]:case for case in cases}
    if {item.get("caseId") for item in predictions} != set(expected): raise GradeError("grader returned unknown, duplicate, or missing case IDs")
    tp=fp=fn=0
    for result in predictions:
        case=expected[result["caseId"]]; labels=result.get("labels")
        if not isinstance(labels,list) or len(labels)!=len(case["claims"]): raise GradeError("judge must return one label for every supplied claim")
        received={}
        for label in labels:
            if not isinstance(label,dict) or set(label)!={"claimId","supported"} or not isinstance(label.get("claimId"),str) or type(label.get("supported")) is not bool or label["claimId"] in received: raise GradeError("judge returned an invalid claim label")
            received[label["claimId"]]=label["supported"]
        if set(received)!={claim["claimId"] for claim in case["claims"]}: raise GradeError("judge returned an unknown or missing claim ID")
        for claim in case["claims"]:
            unsupported=not claim["supported"]; flagged=not received[claim["claimId"]]
            tp+=int(flagged and unsupported); fp+=int(flagged and not unsupported); fn+=int(not flagged and unsupported)
    precision=tp/(tp+fp) if tp+fp else 0.0; recall=tp/(tp+fn) if tp+fn else 0.0
    return {"precision":precision,"recall":recall,"f1":2*precision*recall/(precision+recall) if precision+recall else 0.0,"totalClaims":tp+fn}
def docker_arguments(submission,cases,image=IMAGE):
    return ["docker","run","--rm","--network","none","--read-only","--cap-drop","ALL","--security-opt","no-new-privileges","--user","65534:65534","--cpus","1","--memory","512m","--pids-limit","64","--tmpfs","/tmp:rw,noexec,nosuid,size=32m,mode=1777","--mount",f"type=bind,src={Path(submission).resolve()},dst=/input/submission.zip,readonly","--mount",f"type=bind,src={Path(cases).resolve()},dst=/input/cases.jsonl,readonly",image]
def grade(data,submission,*,docker="docker",image=IMAGE):
    cases=read_jsonl(Path(data)/"hidden.jsonl")
    with tempfile.TemporaryDirectory(prefix="ragtron-r3-grade-") as directory:
        case_file=Path(directory)/"cases.jsonl"; case_file.write_text(unlabeled(cases),encoding="utf-8")
        command=docker_arguments(submission,case_file,image); command[0]=docker
        completed=subprocess.run(command,capture_output=True,text=True,timeout=45,check=False)
    try: result=json.loads(next(line for line in reversed(completed.stdout.splitlines()) if line.strip()))
    except (StopIteration,json.JSONDecodeError) as error: raise GradeError("Docker grader did not return normalized JSON") from error
    if completed.returncode or result.get("ok") is not True: raise GradeError("Docker grader failed")
    return score_predictions(cases,result.get("predictions",[]))
def main():
    parser=argparse.ArgumentParser(); parser.add_argument("--data",required=True,type=Path); parser.add_argument("--submission",required=True,type=Path); parser.add_argument("--docker",default="docker"); parser.add_argument("--image",default=IMAGE); args=parser.parse_args()
    print(json.dumps(grade(args.data,args.submission,docker=args.docker,image=args.image),sort_keys=True))
if __name__=="__main__": main()
