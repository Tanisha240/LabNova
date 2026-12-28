import 'dotenv/config';
import app from './app.js';
import {connectDB} from './config/db.js';

// Local / long-running entry point. On Vercel the Express framework uses app.js directly.
const port=process.env.PORT||5000;
connectDB().then(()=>app.listen(port,()=>console.log(`LabNova API running on http://localhost:${port}`)))
 .catch(err=>{console.error('Startup failed:',err.message);process.exit(1);});
