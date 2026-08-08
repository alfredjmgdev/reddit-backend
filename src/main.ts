import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { Client } from 'pg';

async function ensureSchemaExist() {
  const client = new Client({
    host: process.env.DB_HOST || 'postgresql',
    port: Number(process.env.DB_PORT) || 5432,
    user: process.env.DB_USER || 'postgres',
    password: process.env.DB_PASSWORD || 'Megapostgresql624891*',
    database: process.env.DB_NAME || 'alfred_db',
  });

  try {
    await client.connect();
    await client.query('CREATE SCHEMA IF NOT EXISTS reddit;');
    await client.end();
  } catch (err: any) {
    console.warn('Schema reddit initialization warning:', err.message);
  }
}

async function bootstrap() {
  await ensureSchemaExist();
  const app = await NestFactory.create(AppModule);
  app.enableCors();
  const port = process.env.PORT ?? 7106;
  await app.listen(port, '0.0.0.0');
}
bootstrap();
