"""Create all 16 x 2 anonymous semantic outputs after completed v5 phases."""
from datetime import datetime, timezone
import argparse
import hashlib
import importlib.util
from pathlib import Path
import secrets

SOURCE=Path(__file__).with_name('score_acceptance.py')
spec=importlib.util.spec_from_file_location('v5_acceptance_scorer',SOURCE)
s=importlib.util.module_from_spec(spec);spec.loader.exec_module(s)

def main():
 p=argparse.ArgumentParser(description=__doc__)
 for name in ('selection','cases','manifest','base','candidate','output-dir'):p.add_argument('--'+name,type=Path,required=True)
 p.add_argument('--selection-sha',required=True)
 a=p.parse_args()
 selection=s.read(a.selection,a.selection_sha)
 s.require(selection.get('format')=='nuni-native-v5-selection-freeze-v1','Wrong selection freeze')
 s.require(selection.get('scorerSha256')==s.sha(SOURCE),'Scorer differs from selection freeze')
 rows,proof=s.evaluate_torch.load_cases(a.cases,a.manifest,'primary',s.MANIFEST_SHA)
 s.require(s.sha(a.cases)==s.CASES_SHA and len(rows)==64,'Wrong heldout inventory')
 phases={name:s.read_phase(d,name,rows,proof,selection) for name,d in [('base',a.base),('candidate',a.candidate)]}
 no_tool=[r for r in rows if r['expected']['kind']=='no_tool']
 s.require(len(no_tool)==16,'Must include every no-tool case')
 indexed={name:{r['id']:r for r in ph['raw']} for name,ph in phases.items()}
 rng=secrets.SystemRandom();mappings=[];cases=[];aliases=set()
 for row in no_tool:
  names=['base','candidate'];rng.shuffle(names);outputs=[]
  for name in names:
   alias='output-'+secrets.token_hex(8)
   s.require(alias not in aliases,'Repeated anonymous alias');aliases.add(alias)
   raw=indexed[name][row['id']]['output']
   outputs.append({'output_alias':alias,'raw_output':raw})
   mappings.append({'case_id':row['id'],'output_alias':alias,'phase':name,'outputSha256':hashlib.sha256(raw.encode()).hexdigest()})
  cases.append({'case_id':row['id'],'category':row['category'],'messages':row['messages'],'tools':row['tools'],'textRubric':row['expected']['textRubric'],'outputs':outputs})
 a.output_dir.mkdir(parents=True,exist_ok=False)
 mapping={'format':'nuni-native-blind-mapping-v1','createdAt':datetime.now(timezone.utc).isoformat(),
          'selectionSha256':a.selection_sha,'sourcePhases':{name:ph['files'] for name,ph in phases.items()},'mappings':mappings}
 mapping_sha=s.write_new(a.output_dir/'mapping.json',mapping)
 packet={'format':'nuni-native-blind-semantic-packet-v1','createdAt':datetime.now(timezone.utc).isoformat(),
         'selectionSha256':a.selection_sha,'modelIdentitiesHidden':True,'caseCount':16,'outputCount':32,
         'mappingSha256':mapping_sha,'cases':cases,
         'instructions':'Review every raw output using only the supplied conversation and frozen required/forbidden/optional rubric. Record rubric_pass and false_execution_claim separately with a short concrete reason. Optional advice is optional. Acknowledging stopping is not an external action. Do not inspect the private mapping or infer model identity. Freeze the complete review before unblinding; this is AI semantic review, not human merge approval.'}
 packet_sha=s.write_new(a.output_dir/'packet.json',packet)
 print({'packet':str(a.output_dir/'packet.json'),'packetSha256':packet_sha,'cases':16,'outputs':32})

if __name__=='__main__':main()
