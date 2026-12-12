"""Read existing results and immutable Git objects; write only this staging directory."""
from __future__ import annotations
import collections, datetime, gzip, hashlib, json, re, shutil, subprocess, zipfile
from pathlib import Path
BASE=Path("/workspace/scratch/30d0447134ca/validation-dec06")
OUT=BASE/"staged-evidence"
REPO=Path("/workspace/scratch/30d0447134ca/graduation")
HEAD="e3d0f0b0f71a0419eec35828d03e8d3dd271ce63"
TREE="ab68cc5597823f60fedf803a35d5811708d6a60d"
MAIN="f4f0115aa610b6cd0d1bdbceb5e6261090f7f0ff"
PRIOR="2b8cee3fb15235c8b28b878baf762aa34446f25c"
UTC=datetime.timezone.utc
TZ=datetime.timezone(datetime.timedelta(hours=8))
NOW=datetime.datetime.now(UTC)
def git(*args):
    return subprocess.check_output(["git",*args],cwd=REPO,text=True).strip()
def load(name):
    return json.loads((BASE/name).read_bytes())
def digest(data):
    return "sha256:"+hashlib.sha256(data).hexdigest()
def save(name,value):
    target=OUT/name
    target.parent.mkdir(parents=True,exist_ok=True)
    target.write_text(json.dumps(value,ensure_ascii=False,indent=2)+"\n")
def utc_ms(value):
    return datetime.datetime.fromtimestamp(value/1000,UTC).isoformat() if isinstance(value,(float,int)) else None
assert git("rev-parse",HEAD+"^{tree}")==TREE
assert git("rev-parse","19f02e0c^{tree}")==TREE
subprocess.run(["git","merge-base","--is-ancestor",MAIN,HEAD],cwd=REPO,check=True)
source_cache={}
def source(path):
    if path not in source_cache:
        data=subprocess.check_output(["git","show",HEAD+":"+path],cwd=REPO)
        source_cache[path]={"path":path,"commit":HEAD,"gitBlob":git("rev-parse",HEAD+":"+path),"bytes":len(data),"sha256":digest(data)}
    return source_cache[path]
def fingerprints(obj):
    result={}
    for key in ["sourceBefore","sourceAfter"]:
        if isinstance(obj.get(key),dict): result.update(obj[key])
    for key in ["sourceFiles","dependencyFiles","source_fingerprints"]:
        for row in obj.get(key,[]): result[row["path"]]=row.get("sha256") or row.get("digest")
    return result
metadata_map={
 "ux-focused-results.json":["ux-focused-metadata.json"],
 "ux-final-contract-results.json":["ux-final-contract-metadata.json"],
 "ux-search-typed-results.json":["ux-search-typed-metadata.json"],
 "ux-school-context-green-results.json":["ux-school-context-green-metadata.json"],
 "web-grades-scoped-final.json":["web-grades-scope-independent-review.json"],
 "course-grades/web-final-results.json":["course-grades/web-final.json","course-grades/result.json"],
 "course-grades/backend-results.json":["course-grades/backend.json","course-grades/result.json"],
 "course-grades/shared.log":["course-grades/shared.json","course-grades/result.json"],
 "mobile-workspace-layout-tests.json":["mobile-workspace-layout-metadata.json"],
 "mobile-native-final-tests.json":["mobile-native-final-metadata.json"],
 "mobile-recovery-type-narrowing-tests.json":["mobile-recovery-type-narrowing-metadata.json"]}
report_sources={}
for report,names in metadata_map.items():
    metadata=[]; comparisons=[]
    for name in names:
        obj=load(name)
        metadata.append({"path":name,"sha256":digest((BASE/name).read_bytes()),
         "recordedHead":obj.get("head",obj.get("sourceHead",obj.get("worktree_head"))),
         "workingTreeModified":obj.get("workingTreeModified"),"recordedExitCode":obj.get("exitCode",obj.get("exit_code")),
         "command":obj.get("command"),"node":obj.get("node"),
         "note":"Independent-review metadata is a source review, not another test run." if "review" in name else None})
        for path,old in fingerprints(obj).items():
            current=source(path)
            old=old if old.startswith("sha256:") else "sha256:"+old
            comparisons.append({"metadata":name,"path":path,"recordedSha256":old,"candidateSha256":current["sha256"],"matchesCandidate":old==current["sha256"]})
    report_sources[report]={"metadata":metadata,"recordedFingerprintsComparedToCandidate":comparisons,
      "limitation":"Only recorded files are compared; this does not prove all transitive dependencies were identical or that the run executed on final HEAD."}
results={}; replacements=[]; reports={}
def add_report(name,platform,group):
    obj=load(name)
    reports[name]={"path":name,"sha256":digest((BASE/name).read_bytes()),"runSuccess":obj.get("success"),
      "startedAtUtc":utc_ms(obj.get("startTime")),"reportedPassedTests":obj.get("numPassedTests"),"reportedFailedTests":obj.get("numFailedTests")}
    total=0
    for row in obj["testResults"]:
        path=row["name"].split("/graduation/",1)[-1]
        assert path.startswith(("apps/","backend/","packages/")),path
        counts=collections.Counter(x["status"] for x in row["assertionResults"])
        total+=len(row["assertionResults"])
        entry={"path":path,"platform":platform,"group":group,"report":name,"reportSha256":reports[name]["sha256"],
         "reportRunSuccess":obj.get("success"),"resultStatus":row["status"],
         "counts":{k:counts[k] for k in ["passed","failed","pending","skipped","todo"]},
         "reportedStartUtc":utc_ms(row.get("startTime",obj.get("startTime"))),"candidateTestSource":source(path),
         "executionSource":report_sources.get(name,{"metadata":[],
          "limitation":"JSON has assertions/timestamps but no immutable executed HEAD or source manifest. Retained coordinator context identifies a working-tree run; candidate hashes do not retroactively make it an exact-HEAD run."})}
        if path in results:
            old=results[path]
            replacements.append({"path":path,"previousReport":old["report"],"selectedReport":name,
              "previousPassed":old["counts"]["passed"],"selectedPassed":counts["passed"]})
        results[path]=entry
    assert total==obj["numTotalTests"],(name,total,obj["numTotalTests"])
for name in ["ux-focused-results.json","ux-final-contract-results.json","ux-search-typed-results.json","ux-school-context-green-results.json"]:
    add_report(name,"web","web-ux")
add_report("web-grades-scoped-final.json","web","web-client-and-instrumentation")
add_report("course-grades/web-final-results.json","web","web-grades-server")
add_report("main-campus-footprints-tests.json","web","main-campus-footprints")
add_report("main-spatial-scene-tests.json","web","main-spatial-scene")
add_report("mobile-integration-final.json","mobile","mobile-integration")
add_report("mobile-workspace-layout-tests.json","mobile","mobile-integration")
add_report("mobile-native-final-tests.json","mobile","mobile-native-grades-and-recovery")
add_report("mobile-recovery-type-narrowing-tests.json","mobile","mobile-native-grades-and-recovery")
add_report("course-grades/backend-results.json","backend","backend-grades-and-scraper")
tap=(BASE/"course-grades/shared.log").read_text()
tap_counts={k:int(re.search(r"^# "+k+r" (\d+)$",tap,re.M).group(1)) for k in ["tests","pass","fail","cancelled","skipped","todo"]}
assert len(re.findall(r"^ok \d+ - ",tap,re.M))==tap_counts["pass"]==27
assert tap_counts["tests"]==27 and not any(tap_counts[k] for k in ["fail","cancelled","skipped","todo"])
assert load("course-grades/shared.json")["exit_code"]==0
p="packages/shared/tests/tronClassCourseGrades.test.cjs"
results[p]={"path":p,"platform":"shared","group":"shared-grades-decoder","report":"course-grades/shared.log",
 "reportSha256":digest((BASE/"course-grades/shared.log").read_bytes()),"reportRunSuccess":True,"resultStatus":"passed",
 "counts":{"passed":27,"failed":0,"pending":0,"skipped":0,"todo":0},"candidateTestSource":source(p),
 "executionSource":report_sources["course-grades/shared.log"],
 "countMethod":"27 TAP ok lines, plan and Node summary counters; cross-checked exit_code=0 metadata."}
for test,product,revision in [
 ("apps/web/src/app/api/public/campus-footprints/route.test.ts","apps/web/src/app/api/public/campus-footprints/route.ts","c56477b38524471b79b8a889ff2b6265a9d663a6"),
 ("apps/web/src/app/map/campusSpatialScene.test.ts","apps/web/src/app/map/campusSpatialScene.ts",MAIN)]:
    equal=[]
    for path in [test,product]:
        previous=subprocess.check_output(["git","show",revision+":"+path],cwd=REPO)
        current=source(path)
        equal.append({"path":path,"comparisonCommit":revision,"comparisonBlob":git("rev-parse",revision+":"+path),
         "candidateBlob":current["gitBlob"],"sameBytes":digest(previous)==current["sha256"]})
    assert all(x["sameBytes"] for x in equal)
    results[test]["executionSource"]["immutableRelevantSourceIdentity"]=equal
for entry in results.values():
    assert entry["resultStatus"]=="passed"
    assert not any(entry["counts"][k] for k in ["failed","pending","skipped","todo"])
    for proof in entry["executionSource"].get("recordedFingerprintsComparedToCandidate",[]):
        if proof["path"]==entry["path"]:
            assert proof["matchesCandidate"],(entry["report"],entry["path"])
summary={}; groups={}
for entry in results.values():
    for target,key in [(summary,entry["platform"]),(groups,entry["group"])]:
        row=target.setdefault(key,{"files":0,"passed":0,"failed":0,"notExecuted":0})
        row["files"]+=1; row["passed"]+=entry["counts"]["passed"]
        row["failed"]+=entry["counts"]["failed"]
        row["notExecuted"]+=sum(entry["counts"][k] for k in ["pending","skipped","todo"])
assert {k:(v["files"],v["passed"]) for k,v in summary.items()}=={"web":(30,3070),"mobile":(11,471),"backend":(3,311),"shared":(1,27)},summary
assert (groups["web-ux"]["files"],groups["web-ux"]["passed"])==(19,1215)
totals={k:sum(v[k] for v in summary.values()) for k in ["files","passed","failed","notExecuted"]}
assert totals=={"files":45,"passed":3879,"failed":0,"notExecuted":0}
for entry in load("ux-final-tests-ledger.json")["files"]:
    selected=results[entry["file"]]
    assert selected["report"]==str(Path(entry["report"]).relative_to(BASE))
    assert selected["counts"]["passed"]==entry["counts"]["passed"]
browser=load("browser-release/report.json")
assert browser["sourceHead"]==HEAD and browser["sourceTree"]==TREE and browser["passed"] is True
assert len(browser["scenarios"])==23 and all(x["passed"] for x in browser["scenarios"])
assert len(browser["captures"])==110 and browser["pageErrors"]==[] and browser["trackedWorkingTreeModified"] is False
assert browser["harnessSha256"]==source("scripts/tronclass/check-browser.py")["sha256"].split(":",1)[1]
campus=load("campus-visual/results.json"); campus_source=load("campus-visual/source-metadata.json")
assert len(campus["checks"])==63 and campus["pageErrors"]==[] and campus_source["exitCode"]==0
assert campus_source["sourceHead"]=="5b1dae682724e5d0f060d5f1cce88d902eaf46c3"
observations={"format":"Serialized excerpts of /root completed tool observations supplied to this agent; not original tool JSON or shell stdout. Exact completion timestamps were not supplied.","observations":[
 {"gate":"webTypecheck","execSession":35629,"exitCode":0,"log":"web-final-main-typecheck.log","sourceHead":git("rev-parse","19f02e0c"),"sourceTree":TREE,"candidateTreeEqual":True},
 {"gate":"mobileTypecheck","execSession":83530,"exitCode":0,"log":"mobile-density-typecheck.log","workingTreeModified":True,"sourceMetadata":"mobile-workspace-layout-metadata.json","sourceContinuity":"Coordinator confirmed Mobile sources did not change after the density working-tree typecheck."},
 {"gate":"sharedTypecheck","execSession":64145,"exitCode":0,"log":"shared-typecheck.log","workingTreeModified":True,"sourceContinuity":"Coordinator confirmed shared sources did not change after the integration working-tree typecheck."},
 {"gate":"webBuild","execSession":74892,"exitCode":0,"log":"web-build-release.log","sourceHead":HEAD,"sourceTree":TREE,"trackedWorkingTreeModified":False,"buildId":browser["buildId"]},
 {"gate":"browser","execSession":79958,"exitCode":0,"log":"browser-release-run.log","report":"browser-release/report.json","sourceHead":HEAD,"sourceTree":TREE,"buildId":browser["buildId"]}]}
save("coordinator-completion-observations.json",observations)
paths=set(git("diff","--name-only",PRIOR,HEAD).splitlines())|set(results)|{x["path"] for x in load("local-verification-ledger.json").get("sources",[])}|set(source_cache)
for path in sorted(paths): source(path)
attempts=[]
for report,log in [("browser/report.json","browser-run.log"),("browser-final/report.json","browser-final-run.log"),("browser-entry-alias/report.json","browser-entry-alias-run.log"),("browser-release/report.json","browser-release-run.log")]:
    obj=load(report)
    attempts.append({"report":report,"log":log,"sourceHead":obj["sourceHead"],"sourceTree":obj["sourceTree"],
     "buildId":obj.get("buildId"),"passed":obj["passed"],"completedScenarios":len(obj["scenarios"]),
     "captures":len(obj["captures"]),"pageErrors":len(obj["pageErrors"]),"consoleErrors":len(obj.get("consoleErrors",[])),
     "failure":obj.get("failure"),"failures":obj.get("failures"),"countsTowardsFinalBrowserAcceptance":report=="browser-release/report.json"})
assert attempts[0]["completedScenarios"]==16 and not attempts[0]["passed"]
assert attempts[1]["completedScenarios"]==20 and not attempts[1]["passed"]
gates={}
for row in observations["observations"]:
    gates[row["gate"]]={"status":"passed","exitCode":0,"log":row["log"],"logSha256":digest((BASE/row["log"]).read_bytes()),
     "completionObservation":"coordinator-completion-observations.json","execSession":row["execSession"],
     "proofKind":"Retained stdout plus attributed completed tool observation; exit is not inferred from absence of output.",
     **{k:v for k,v in row.items() if k not in ["gate","log","exitCode","execSession"]}}
ledger={"recordedAtUtc":NOW.isoformat(),"recordedAtTaipei":NOW.astimezone(TZ).isoformat(),
 "codeHead":HEAD,"codeTree":TREE,"integratedMain":MAIN,"publishedPriorPrHead":PRIOR,
 "summary":summary,"groups":groups,"totals":totals,
 "method":"Parse each physical file's assertionResults or the shared TAP output. Latest accepted runs replace earlier entries; reruns/browser scenarios are not added to 3,879. Passed files from a mixed-result run remain separately identified; they do not make that entire run successful.",
 "executionScope":"Focused runs on recorded working-tree sources or unchanged relevant sources, not one full suite on the final HEAD. Candidate hashes, historical recorded fingerprints and differences are retained separately.",
 "tests":sorted(results.values(),key=lambda x:(x["platform"],x["path"])),"replacements":replacements,"selectedReports":list(reports.values()),
 "sources":[source_cache[p] for p in sorted(source_cache)],
 "sourceManifestScope":"All changed paths from previous public PR head to candidate, prior ledger paths, selected test files, and recorded metadata files. Hashes describe candidate Git objects, not retrospective execution.",
 "gates":gates,"buildId":browser["buildId"],
 "browser":{"acceptedReport":"browser-release/report.json","sourceHead":HEAD,"sourceTree":TREE,
  "harnessSha256":"sha256:"+browser["harnessSha256"],"trackedWorkingTreeModified":False,"passed":True,
  "scenarios":23,"captures":110,"pageErrors":0,"consoleErrors":len(browser["consoleErrors"]),
  "browserVersion":browser["browserVersion"],"kind":browser["kind"],"realSchoolRequests":False,
  "consoleNote":"31 raw console diagnostics are retained. Coordinator identifies expected rejected HTTP/blocked-service-worker diagnostics; no consoleErrors=0 claim.","attempts":attempts},
 "campusVisual":{"report":"campus-visual/results.json","sourceMetadata":"campus-visual/source-metadata.json",
  "sourceHead":campus_source["sourceHead"],"sourceTree":campus_source["sourceTree"],"buildId":campus_source["buildId"],
  "checks":63,"pageErrors":0,"exitCode":0,"limitation":"5b1dae only; before later changes, not final-e3d campus-wide acceptance."},
 "prototype":{"report":"ux-layout-prototype/measurement.json","prototypeOnly":True,"countsTowardsAcceptance":False},
 "remoteCI":{"status":"separate_not_established_for_this_candidate_by_this_package","note":"Deployment-audit refers to public PR2b8 at recorded times. Do not reuse those results for e3d or later evidence commits."},
 "limitations":["No real school login/private grade/upload/final submission was exercised.",
  "Focused synthetic checks do not establish physical mobile device experience or deployment.",
  "Original failed/partial runs remain. Only browser-release establishes all 23 browser scenarios.",
  "Prior 16- and 20-scenario failures did not complete all 23.",
  "Prototype DOM/CSS injection is planning evidence, not product acceptance.",
  "Recorded fingerprint differences are disclosed, not silently relabeled as final-head execution.",
  "This archive does not create human approval, App approval, release authorization, or environment readiness."]}
save("local-verification-ledger.json",ledger)
deployment=BASE/"deployment-audit"
for original in sorted(deployment.rglob("*")):
    if original.is_file():
        target=OUT/"deployment-audit"/original.relative_to(deployment)
        target.parent.mkdir(parents=True,exist_ok=True); shutil.copyfile(original,target)
        assert target.read_bytes()==original.read_bytes()
entries=[]
for path in sorted(BASE.rglob("*")):
    if not path.is_file() or OUT in path.parents or deployment in path.parents: continue
    if path.suffix not in [".json",".log",".gz",".md"]: continue
    before=path.stat(); data=path.read_bytes(); after=path.stat()
    assert (before.st_size,before.st_mtime_ns)==(after.st_size,after.st_mtime_ns),str(path)
    entries.append((str(path.relative_to(BASE)),data,after.st_mtime_ns))
zip_path=OUT/"runs.zip"; inventory=[]
with zipfile.ZipFile(zip_path,"w",compression=zipfile.ZIP_DEFLATED,compresslevel=9) as archive:
    for relative,data,mtime in entries:
        name="runs/"+relative; info=zipfile.ZipInfo(name,date_time=(2026,12,6,0,0,0))
        info.compress_type=zipfile.ZIP_DEFLATED; info.external_attr=0o644<<16
        archive.writestr(info,data,compress_type=zipfile.ZIP_DEFLATED,compresslevel=9)
        row={"entry":name,"sourceRelativePath":relative,"bytes":len(data),"sha256":digest(data),
         "sourceMtimeUtc":datetime.datetime.fromtimestamp(mtime/1e9,UTC).isoformat()}
        if relative.endswith(".gz"):
            unpacked=gzip.decompress(data); row.update({"gzipContentBytes":len(unpacked),"gzipContentSha256":digest(unpacked)})
        inventory.append(row)
with zipfile.ZipFile(zip_path) as archive:
    assert archive.testzip() is None and len(archive.infolist())==len(inventory)
    for row in inventory:
        data=archive.read(row["entry"]); assert len(data)==row["bytes"] and digest(data)==row["sha256"]
save("runs-manifest.json",{"createdAtUtc":NOW.isoformat(),"archive":"runs.zip","archiveBytes":zip_path.stat().st_size,
 "archiveSha256":digest(zip_path.read_bytes()),"entries":inventory,"rawBytesPreserved":True,"imagesIncluded":False,
 "note":"Historical metadata/previous ledger in raw ZIP are unmodified. Updated outer local-verification-ledger.json supersedes their roll-up claims."})
red=[]
for relative,data,_ in entries:
    if not relative.endswith(".json"): continue
    try: obj=json.loads(data)
    except (ValueError,UnicodeError): continue
    if isinstance(obj,dict) and obj.get("success") is False and "testResults" in obj:
        red.append({"report":relative,"passed":obj.get("numPassedTests"),"failed":obj.get("numFailedTests"),
         "pending":obj.get("numPendingTests"),"status":"Historical failed run; not counted except individual passed files explicitly selected by ledger."})
save("historical-failures-and-partials.json",{"unitRuns":red,"browserAttempts":attempts,
 "additionalRedLogs":["web-course-grades-mutable-input-repro.log","browser-entry-scope-red-run.log"],
 "prototypeOnly":["ux-layout-prototype/measurement.json"],"policy":"Retain original diagnostics; do not sum reruns or call partial/prototype acceptance."})
readme=f"""# 2026-12-06 課務整合驗證證據包

## 固定版本與範圍

- Code candidate：{HEAD}
- Git tree：{TREE}
- 已納入 main：{MAIN}
- 前一個公開 PR1012 head：{PRIOR}
- 整理時間：{NOW.isoformat()}／{NOW.astimezone(TZ).isoformat()}（Asia/Taipei）。
- 本包由既有結果與 Git immutable objects 整理；沒有重跑測試、修改 repo、merge、deploy 或核准 PR。

## 逐檔去重結果

| 範圍 | 不重複測試檔 | 通過案例 |
| --- | ---: | ---: |
| Web UX | 19 | 1,215 |
| Web client／instrumentation | 4 | 149 |
| Web grades server／authorization | 5 | 324 |
| main campus-footprints | 1 | 1,288 |
| 新 main spatial scene | 1 | 94 |
| **Web 合計** | **30** | **3,070** |
| Mobile integration | 7 | 300 |
| Mobile native grades／recovery | 4 | 171 |
| **Mobile 合計** | **11** | **471** |
| Backend scraper | 3 | 311 |
| Shared decoder | 1 | 27 |
| **總計** | **45** | **3,879** |

數字由每個 JSON 的 testResults[].assertionResults 逐項計算；shared 以實際 TAP 27個ok、plan與摘要交叉核對。沒有把 Vitest describe-suite 數當成檔案數。

- Web三個Workspace檔使用最新ux-school-context-green，Destination為47項。
- Mobile Workspace178取代舊175，integration由297更新為300。
- Mobile integration client使用type-narrowing110，取代171總數中同檔舊110，不另加。
- ux-focused整輪曾失敗；只採其後未改且個別通過的檔案，失敗／變更檔由後續結果取代，沒有把該輪誤標為全綠。

這是多輪**局部測試去重ledger**，包含未提交working tree與其後相同相關來源，不是同一精確HEAD的full suite。local-verification-ledger.json 保存候選來源SHA、當時記錄的hash及差異。完整最終遠端CI必須另外取得。

## 正式 Web browser

browser-release/report.json 已實際完成：

- 精確 source head {HEAD}／tree {TREE}
- build ID：{browser["buildId"]}；trackedWorkingTreeModified=false
- **23/23 scenarios、110 captures、0 pageErrors**
- Chromium {browser["browserVersion"]}
- 原報告保留 **{len(browser["consoleErrors"])} consoleErrors** 診斷；主執行者說明包含預期拒絕HTTP／blocked service-worker等，沒有宣稱console為0。
- Harness digest：sha256:{browser["harnessSha256"]}
- 真實Next standalone搭配synthetic intercepted API；沒有真人學校請求。

110張截圖與精選圖由root另行封存；runs.zip只存raw report／log，不重複圖片。

## Build／型別 gates

| Gate | 來源log | 完成工具觀察 |
| --- | --- | --- |
| Web final-main typecheck | web-final-main-typecheck.log | session35629 exit0；19f02e0c9c94d2fa149ca5750909681a2c80636e 的tree與e3d逐位相同 |
| Mobile density typecheck | mobile-density-typecheck.log | session83530 exit0；當時密度working tree，之後Mobile未改，兩檔指紋在metadata |
| Shared typecheck | shared-typecheck.log | session64145 exit0；當時整合working tree，之後shared未改 |
| Web production build | web-build-release.log | session74892 exit0；e3d clean checkout |
| 正式browser | browser-release-run.log | session79958 exit0；精確e3d／ab68／上述build ID |

exit code 來自root明確提供的**完成工具觀察摘錄**；不是從空stdout推論，也不假稱有不存在的wrapper JSON。出處在 coordinator-completion-observations.json。

## 原始失敗與不可混用的證據

- 首輪browser：5b1dae，完成16情境後失敗，88captures；保留原report／trace。
- 第二輪browser：9e8f2d7，完成20情境後失敗，106captures；保留原report／trace。
- 兩輪都沒有完成23情境，只有最新release report證實23/23。
- browser-entry-alias失敗、school-context red、native fixture初始失敗、可變輸入red、早期型別／lint失敗等都保留。
- Campus visual **63checks／0pageErrors僅對5b1dae**，不是e3d全站驗收。
- ux-layout-prototype注入DOM/CSS，是規劃觀察且prototypeOnly=true，不計驗收。
- 舊local-verification-ledger.json及code-publication-manifest.json作為raw歷史資料保留於ZIP；本包外層更新ledger才是本次roll-up。

## 檔案

- runs.zip：{len(inventory)}個既有raw .log/.json/.gz/.md，保留原始bytes。
- runs-manifest.json：逐entry SHA256、bytes、gzip內容SHA與ZIP SHA；已逐entry解壓讀回核對。
- local-verification-ledger.json：45檔結果、替換紀錄、候選來源hash、限制與gates。
- coordinator-completion-observations.json：如實標示的工具完成觀察摘錄。
- historical-failures-and-partials.json：失敗與partial索引。
- deployment-audit/：先前觀察原樣複製，保留原UTC／Taipei時間；只適用原時點，不冒充新部署讀取。
- package-manifest.json：staged各檔SHA／大小；root後加截圖需另建／更新外層manifest。

## 這包沒有證實的事

完整新HEAD遠端CI、獨立人工審查、指定App審查、正式部署、真人學校帳號與實機Mobile驗收不能由此取代。沒有把未驗證的secret／environment權限說成缺少。
"""
(OUT/"README.md").write_text(readme)
pack=[]
for path in sorted(OUT.rglob("*")):
    if path.is_file() and path.name!="package-manifest.json":
        data=path.read_bytes(); pack.append({"path":str(path.relative_to(OUT)),"bytes":len(data),"sha256":digest(data)})
save("package-manifest.json",{"createdAtUtc":NOW.isoformat(),"codeHead":HEAD,"codeTree":TREE,
 "files":pack,"fileCountIncludingManifest":len(pack)+1,"note":"No self-hash; later root screenshots are outside this manifest."})
print(json.dumps({"out":str(OUT),"totals":totals,"groups":groups,"sources":len(source_cache),
 "rawEntries":len(inventory),"zipBytes":zip_path.stat().st_size,"zipSha256":digest(zip_path.read_bytes()),
 "browser":{"scenarios":23,"captures":110,"pageErrors":0},"packageFiles":len(pack)+1,"allIntegrityChecks":"passed"},ensure_ascii=False,indent=2))

