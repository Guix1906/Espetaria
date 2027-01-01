import { describe, expect, it } from 'vitest';
import { LINK_WAIT_MS, linkNoticeOf } from '../useLinkNotice';

describe('link de pagamento que sai sozinho', () => {
  it('avisa quando saiu e pede o envio manual quando falhou ou demorou', () => {
    expect(linkNoticeOf(null, 0)).toBe('SENDING');
    expect(linkNoticeOf({ status: 'SENDING' }, 3000)).toBe('SENDING');
    expect(linkNoticeOf({ status: 'SENT' }, LINK_WAIT_MS * 3)).toBe('SENT');
    expect(linkNoticeOf({ status: 'PENDING', last_error: 'D-API 500' }, 3000)).toBe('MANUAL');
    for (const status of ['FAILED', 'SKIPPED']) expect(linkNoticeOf({ status }, 0)).toBe('MANUAL');
    expect(linkNoticeOf(null, LINK_WAIT_MS)).toBe('MANUAL');
  });
});