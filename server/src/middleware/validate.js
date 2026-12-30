import { BadRequestError } from '../utils/errors.js';

export function validate(schema, target = 'body') {
  return (req, _res, next) => {
    const parsed = schema.safeParse(req[target]);
    if (!parsed.success) {
      const details = parsed.error.issues.map((issue) => ({
        field: issue.path.join('.'),
        message: issue.message,
      }));
      return next(new BadRequestError('Validation échouée', details));
    }
    req[target] = parsed.data;
    return next();
  };
}
