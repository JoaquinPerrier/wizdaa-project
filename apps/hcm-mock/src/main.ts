import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { HcmMockModule } from './hcm-mock.module';

async function bootstrap() {
  const app = await NestFactory.create(HcmMockModule);
  app.useGlobalPipes(new ValidationPipe({ whitelist: true }));
  const port = process.env.HCM_PORT || 3001;
  await app.listen(port);
  console.log(`HCM Mock server running on port ${port}`);
}
bootstrap();
