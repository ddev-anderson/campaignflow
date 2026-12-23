import { DataSource } from 'typeorm';
import { RedisService } from '../../redis/redis.service';
import { HealthService } from '../health.service';

describe('HealthService', () => {
  let dataSource: { query: jest.Mock };
  let redisService: { ping: jest.Mock };
  let service: HealthService;

  beforeEach(() => {
    dataSource = { query: jest.fn() };
    redisService = { ping: jest.fn() };
    service = new HealthService(
      dataSource as unknown as DataSource,
      redisService as unknown as RedisService,
    );
  });

  it('reports ok when PostgreSQL and Redis are reachable', async () => {
    dataSource.query.mockResolvedValue([{ '?column?': 1 }]);
    redisService.ping.mockResolvedValue(true);

    await expect(service.check()).resolves.toEqual({
      status: 'ok',
      dependencies: { postgres: 'up', redis: 'up' },
    });
    expect(dataSource.query).toHaveBeenCalledWith('SELECT 1');
  });

  it('reports error when PostgreSQL is down', async () => {
    dataSource.query.mockRejectedValue(new Error('connection refused'));
    redisService.ping.mockResolvedValue(true);

    await expect(service.check()).resolves.toEqual({
      status: 'error',
      dependencies: { postgres: 'down', redis: 'up' },
    });
  });

  it('reports error when Redis is down', async () => {
    dataSource.query.mockResolvedValue([]);
    redisService.ping.mockResolvedValue(false);

    await expect(service.check()).resolves.toEqual({
      status: 'error',
      dependencies: { postgres: 'up', redis: 'down' },
    });
  });
});
