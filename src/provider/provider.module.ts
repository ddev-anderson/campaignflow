import { Module } from '@nestjs/common';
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
  ],
  exports: [ProviderService, FAKE_PROVIDER],
})
export class ProviderModule {}
