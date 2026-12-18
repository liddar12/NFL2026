import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

test('hosted collection retry reports held/pending separately from verified complete; daily remains nonblocking', () => {
  const output = execFileSync('python3', ['-c', `
import json, os, pathlib, tempfile
from unittest import mock
from scripts import run_scheduled_collection as S
with tempfile.TemporaryDirectory() as tmp:
 out=pathlib.Path(tmp)/'output'
 env={'NFL_SELFLEARN_COLLECTION_MODE':'record','GITHUB_REPOSITORY':'liddar12/NFL2026','GITHUB_REF':'refs/heads/main',
      'GITHUB_RUN_ID':'123','GITHUB_RUN_ATTEMPT':'1','SELFLEARN_NFL_PUBLICATION_WORKER_TOKEN':'fixture-token',
      'PUBLISHER_WORKFLOW':'daily-pipeline','PUBLISHER_RUN_ID':'123','PUBLISHER_RUN_ATTEMPT':'1',
      'RUNNER_TEMP':tmp}
 with mock.patch.dict(os.environ,{'NFL_COLLECTION_HEALTH_OUTPUT':'1','GITHUB_OUTPUT':str(out)}),mock.patch.object(S.forecast.capture,'disabled_config'):
  for worker,status in [('recording_completed','complete'),('idle','idle'),('pending','pending'),('held','degraded')]:
   with mock.patch.object(S,'invoke_worker',return_value=worker):
    assert S.run('observe-publication','daily.yml',env=env)==0
   assert out.read_text().splitlines()[-1]=='collection_health='+status
  with mock.patch.object(S,'invoke_worker',side_effect=TimeoutError('opaque upstream error')):
   assert S.run('observe-publication','daily.yml',env=env)==0
  assert out.read_text().splitlines()[-1]=='collection_health=degraded'
  for state,complete,verified,health in [('registered',False,False,'pending'),('job_terminal',False,False,'degraded'),('job_terminal',True,False,'degraded'),('job_terminal',True,True,'complete'),('held_late',False,False,'degraded')]:
   with mock.patch.object(S.handoff,'Client'),mock.patch.object(S,'publish_original',return_value={'state':state,'recording_complete':complete,'publication_verified':verified}):
    assert S.run('recover-published',None,env=env)==0
   assert out.read_text().splitlines()[-1]=='collection_health='+health
 print(json.dumps({'verified_health':True}))
`], {cwd:ROOT,encoding:'utf8'});
  assert.match(output, /"verified_health": true/);
  assert.doesNotMatch(output, /opaque upstream error|fixture-token/);
});
