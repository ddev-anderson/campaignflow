import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ListMessagesQueryDto } from '../dto/list-messages-query.dto';

async function validateQuery(query: Record<string, unknown>) {
  const dto = plainToInstance(ListMessagesQueryDto, query);
  const errors = await validate(dto, { whitelist: true, forbidNonWhitelisted: true });
  return { dto, errors };
}

describe('ListMessagesQueryDto', () => {
  it('applies default pagination when no query params are provided', async () => {
    const { dto, errors } = await validateQuery({});

    expect(errors).toEqual([]);
    expect(dto.page).toBe(1);
    expect(dto.limit).toBe(20);
    expect(dto.status).toBeUndefined();
  });

  it('converts query string numbers and accepts a valid status', async () => {
    const { dto, errors } = await validateQuery({
      status: 'failed',
      page: '3',
      limit: '50',
    });

    expect(errors).toEqual([]);
    expect(dto).toMatchObject({ status: 'failed', page: 3, limit: 50 });
  });

  it('rejects an invalid status', async () => {
    const { errors } = await validateQuery({ status: 'unknown' });

    expect(errors).toHaveLength(1);
    expect(errors[0].property).toBe('status');
  });

  it.each(['0', '-1', '1.5', 'abc'])('rejects invalid page=%s', async (page) => {
    const { errors } = await validateQuery({ page });

    expect(errors.map((error) => error.property)).toContain('page');
  });

  it.each(['0', '101', '-5', '2.5', 'abc'])('rejects invalid limit=%s', async (limit) => {
    const { errors } = await validateQuery({ limit });

    expect(errors.map((error) => error.property)).toContain('limit');
  });

  it('rejects unknown query parameters (whitelist enforcement)', async () => {
    const { errors } = await validateQuery({ foo: 'bar' });

    expect(errors.map((error) => error.property)).toContain('foo');
  });
});
