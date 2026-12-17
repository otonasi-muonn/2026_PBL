# 動作テスト用
curl -sS -L -H 'Content-Type: application/json' \
  --data-binary @- "$GAS_WEBAPP_URL" <<EOF
{
  "token": "$GAS_SHARED_SECRET",
  "record": {
    "schemaVersion": 1,
    "kind": "rses-j-response",
    "responseId": "$(cat /proc/sys/kernel/random/uuid)",
    "participantId": "$(cat /proc/sys/kernel/random/uuid)",
    "answeredAt": "$(date -u +%Y-%m-%dT%H:%M:%S.000Z)",
    "utcOffsetMinutes": 540,
    "appMode": "development",
    "answers": ["agree","agree","agree","agree","agree","agree","agree","agree","agree","agree"],
    "itemScores": [3,2,3,3,2,2,3,2,2,3],
    "totalScore": 25
  }
}
EOF
