export function notFound(req,res) {
  res.status(404).json({success:false,message:`Route not found: ${req.method} ${req.originalUrl}`});
}
export function errorHandler(err,req,res,next) {
  console.error(err);
  const status = err.statusCode || (err.name === 'ZodError' || err.name === 'ValidationError' ? 400 : err.name === 'CastError' ? 400 : err.code === 11000 ? 409 : err.type === 'entity.parse.failed' ? 400 : 500);
  const message = err.code === 11000 ? 'A record with this value already exists' :
    err.name === 'ZodError' ? err.issues?.map(issue=>issue.message).join(', ') || 'Validation failed' :
    err.name === 'CastError' ? 'Invalid identifier' :
    err.type === 'entity.parse.failed' ? 'Invalid request body' :
    status >= 500 ? 'Internal server error' : (err.message || 'Request failed');
  res.status(status).json({success:false,message});
}
