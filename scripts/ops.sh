# Ops helpers for Claude sessions (no secrets: the Supabase token is injected by the environment's network secret).
# usage: source scripts/ops.sh ; q "select 1" ; post tick ; deploy bot api cron   (run from repo root)
SB_REF=${SB_REF:-dudelqxvosmmtcojgeys}
q(){ python3 -I -c "import json,sys;print(json.dumps({'query':sys.argv[1]}))" "$1" | curl -s -X POST https://api.supabase.com/v1/projects/$SB_REF/database/query -H 'content-type: application/json' -d @-; echo; }
# fire a cron job server-side; read result: q "select status_code, content from net._http_response where id=<id>"
post(){ q "select net.http_post(url := (select decrypted_secret from vault.decrypted_secrets where name='cron_url') || '?job=$1', headers := jsonb_build_object('content-type','application/json','x-cron-secret',(select decrypted_secret from vault.decrypted_secrets where name='cron_secret')), body := '{}'::jsonb, timeout_milliseconds := 150000) as id"; }
deploy(){ ( cd supabase/functions || exit 1
  for fn in "$@"; do
    args=(-F "metadata={\"entrypoint_path\":\"$fn/index.ts\",\"name\":\"$fn\",\"verify_jwt\":false};type=application/json")
    extra=""; [ $fn = cron -o $fn = api ] && extra="bot/*.ts"
    for f in $fn/*.ts _shared/*.ts $extra; do args+=(-F "file=@$f;filename=$f"); done
    curl -s -X POST "https://api.supabase.com/v1/projects/$SB_REF/functions/deploy?slug=$fn" "${args[@]}" | python3 -I -c "import sys,json;d=json.load(sys.stdin);print(d.get('slug'),d.get('version'),d.get('status'),d.get('message',''))"
  done ) }
# function secrets: curl -s -X POST https://api.supabase.com/v1/projects/$SB_REF/secrets -H 'content-type: application/json' -d '[{"name":"X","value":"Y"}]'
