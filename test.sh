rm -f t.db; DB=t.db PORT=3111 node_modules/.bin/tsx server.ts >/dev/null & P=$!; sleep 3
j(){ curl -s -H 'content-type: application/json' "$@"; echo; }
U=localhost:3111/api
j $U/import -d '[{"subject":"Physics","topic":"Units","type":"Question bank","source":"test","text":"SI unit of force?","options":["newton","joule","watt","pascal"],"answer":0}]'
j $U/exam -d '{"rows":[{"subject":"Physics","topics":"Units","count":1}],"minutes":1,"difficulty":"Mixed","types":["Question bank"]}'
j $U/exam/1 -d '{"state":{"1":{"sel":0}},"action":"pause"}'
j $U/exam/1 -d '{"action":"resume"}'
j $U/exam/1 -d '{"action":"submit"}'
kill $P; rm t.db
