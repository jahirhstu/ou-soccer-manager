import { expect, it } from 'vitest';
import { ConnectionRetry } from '../../apps/whatsapp-worker/src/timing';
it('starts exponential backoff after failures rather than before long initialization attempts',()=>{
  const retry=new ConnectionRetry();expect(retry.take(0)).toBe(false);
  let now=120000;
  for(const delay of [1000,2000,4000,8000,16000,32000,60000,60000]){
    retry.failed(now);expect(retry.take(now+delay-1)).toBe(false);
    expect(retry.take(now+delay)).toBe(true);expect(retry.take(now+delay+1)).toBe(false);
    now+=delay+120000;
  }
  retry.ready();expect(retry.take(now)).toBe(false);
  retry.failed(now);expect(retry.take(now+999)).toBe(false);expect(retry.take(now+1000)).toBe(true);
});
