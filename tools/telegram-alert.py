"""Feed timestamped GeoSync logs on stdin. Only fixed messages leave this host."""
from pathlib import Path
import argparse
import json
import os
import re
import sys
import time
import urllib.request
import urllib.parse

EVENT = re.compile(r'\b(vworld|naver) (인증키 만료|인증 거부|주소 조회 인증 정상|인증 재확인 성공)')
NAMES = {'vworld': 'VWorld', 'naver': '네이버'}
PROBLEMS = {'인증키 만료', '인증 거부'}


def notify(token, target, message):
    body = urllib.parse.urlencode({'chat_id': target, 'text': message}).encode()
    try:
        with urllib.request.urlopen('https://api.telegram.org/bot'+token+'/sendMessage', body, timeout=12) as res:
            return json.load(res).get('ok') is True
    except Exception:
        return False


def monitor(lines, path, send, now):
    state = json.loads(path.read_text()) if path.exists() else {}
    for line in sorted(lines):
        match = EVENT.search(line)
        stamp = line.split(' ', 1)[0]
        if not match or not re.fullmatch(r'\d{4}-\d\d-\d\dT[0-9:.]+Z', stamp):
            continue
        provider, status = match.groups()
        previous = state.get(provider, {})
        if stamp <= previous.get('last', ''):
            continue
        issue = status if status in PROBLEMS else None
        sent = previous.get('sent', 0)
        if issue and (previous.get('issue') != issue or now - sent >= 86400):
            message = f'[GeoSync] {NAMES[provider]} {issue}. 키와 권한을 확인하세요. 다른 주소 API가 정상이면 계속 처리합니다.'
            if not send(message):
                raise RuntimeError('Telegram delivery failed')
            sent = now
        state[provider] = {'issue': issue, 'last': stamp, 'sent': sent}
        temp = path.with_suffix('.tmp')
        temp.write_text(json.dumps(state))
        temp.replace(path)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('state', type=Path)
    args = parser.parse_args()
    os.umask(0o077)
    token = os.environ['TELEGRAM_BOT_TOKEN']
    target = os.environ['TELEGRAM_CHAT_ID']
    monitor(sys.stdin, args.state, lambda msg: notify(token, target, msg), time.time())
