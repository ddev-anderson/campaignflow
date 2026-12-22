import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CircuitBreaker } from './circuit-breaker';
import { loadFakeProvider } from './fake-provider.loader';
import { ProviderService } from './provider.service';
import { FAKE_PROVIDER } from './provider.types';

@Module({
  providers: [
    ProviderService,
    {
      provide: FAKE_PROVIDER,
      useFactory: () => loadFakeProvider(),
    },
    {
      provide: CircuitBreaker,
      inject: [ConfigService],
      useFactory: (configService: ConfigService) =>
        new CircuitBreaker({
          failureThreshold: Number(
            configService.getOrThrow<number>('CIRCUIT_BREAKER_FAILURE_THRESHOLD'),
          ),
          resetTimeoutMs: Number(
            configService.getOrThrow<number>('CIRCUIT_BREAKER_RESET_TIMEOUT_MS'),
          ),
        }),
    },
  ],
  exports: [ProviderService, FAKE_PROVIDER, CircuitBreaker],
})
export class ProviderModule {}
