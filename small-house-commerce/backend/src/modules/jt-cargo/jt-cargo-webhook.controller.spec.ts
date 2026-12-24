import 'reflect-metadata';
import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { describe, expect, it, vi } from 'vitest';
import { JtCargoWebhookController } from './jt-cargo-webhook.controller.js';

function request(body: unknown, headers: Record<string, string> = {}) {
  return { body, headers } as never;
}

describe('JtCargoWebhookController', () => {
  it('registers public callback paths without admin guards', () => {
    expect(Reflect.getMetadata(PATH_METADATA, JtCargoWebhookController)).toBe(
      'webhooks/jt-cargo',
    );
    expect(
      Reflect.getMetadata(
        PATH_METADATA,
        JtCargoWebhookController.prototype.orderStatus,
      ),
    ).toBe('order-status');
    expect(
      Reflect.getMetadata(
        METHOD_METADATA,
        JtCargoWebhookController.prototype.orderStatus,
      ),
    ).toBe(RequestMethod.POST);
  });

  it('maps form callbacks and returns the documented J&T acknowledgement', async () => {
    const callbacks = {
      orderStatus: vi.fn(async () => ({ matched: true, recorded: true })),
      logistics: vi.fn(async () => ({ matched: true, recorded: true })),
      settlement: vi.fn(async () => ({ matched: true, recorded: true })),
    };
    const controller = new JtCargoWebhookController(callbacks as never);
    const body = {
      bizContent: '{"txlogisticId":"PH100001-1"}',
    };
    const headers = {
      apiaccount: 'api-account-synthetic',
      digest: 'signed',
      timestamp: '1700000000000',
    };
    await expect(
      controller.orderStatus(request(body, headers)),
    ).resolves.toEqual({ code: '1', msg: 'success', data: 'SUCCESS' });
    expect(callbacks.orderStatus).toHaveBeenCalledWith(
      {
        apiAccount: 'api-account-synthetic',
        digest: 'signed',
        timestamp: '1700000000000',
      },
      '{"txlogisticId":"PH100001-1"}',
    );

    await controller.logistics(
      request(
        { bizContent: '{"billCode":"200000187863","details":[]}' },
        headers,
      ),
    );
    expect(callbacks.logistics).toHaveBeenCalledWith(
      expect.objectContaining({ apiAccount: 'api-account-synthetic' }),
      '{"billCode":"200000187863","details":[]}',
    );

    await controller.settlement(
      request({ bizContent: '{"waybillNo":"200000187863"}' }, headers),
    );
    expect(callbacks.settlement).toHaveBeenCalledOnce();
  });

  it('propagates a callback signature failure', async () => {
    const callbacks = {
      logistics: vi.fn(async () => {
        throw new Error('Invalid J&T Cargo callback signature');
      }),
    };
    const controller = new JtCargoWebhookController(callbacks as never);
    await expect(
      controller.logistics(
        request({ bizContent: '{}' }, { apiaccount: 'bad' }),
      ),
    ).rejects.toThrow(/signature/);
  });
});
