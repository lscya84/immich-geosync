import runpy
import tempfile
from pathlib import Path

monitor = runpy.run_path(str(Path(__file__).with_name('telegram-alert.py')))['monitor']
with tempfile.TemporaryDirectory() as temp:
    state = Path(temp)/'state.json'
    sent = []
    def send(message):
        sent.append(message)
        return True
    first = '2026-01-01T01:00:00.000Z vworld 인증키 만료 (EXPIRE_KEY) test-secret'
    monitor([first], state, send, 1)
    monitor([first,first.replace('01:00','01:01')], state, send, 61)
    assert len(sent) == 1 and 'test-secret' not in sent[0]
    monitor(['2026-01-01T02:00:00.000Z vworld 주소 조회 인증 정상',first.replace('01:00','03:00')],state,send,7201)
    assert len(sent) == 2
    try:
        monitor([first.replace('vworld','naver')],state,lambda msg:False,8001)
    except RuntimeError:
        pass
    else:
        raise AssertionError('missing retry')
    monitor([first.replace('vworld','naver')], state,send,8002)
    assert len(sent) == 3
print('alert filtering, deduplication, recovery and retry passed')
