require('dotenv').config();

const express = require('express');
const session = require('express-session');
const path = require('path');
const requestLogger = require('./middlewares/requestLogger');
const errorHandler = require('./middlewares/errorHandler');
const securityHeaders = require('./middlewares/securityHeaders');
const webRoutes = require('./routes/webRoutes');
const apiRoutes = require('./routes/apiRoutes');
const chatRoutes = require('./routes/chatRoutes');
const authRoutes = require('./routes/authRoutes');
const { ensureCsrfToken } = require('./middlewares/csrf');
const { startAssessmentWorker } = require('./services/assessmentWorker.service');
const { startTelegramBot, stopTelegramBot } = require('./bot/bot');
const { getHealth, getReadiness } = require('./controllers/apiController');

const app = express();
const port = process.env.PORT || 3000;

app.disable('x-powered-by');
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.use(securityHeaders);

app.use(session({
  secret: process.env.SESSION_SECRET || require('crypto').randomBytes(32).toString('hex'),
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 8 * 60 * 60 * 1000
  }
}));
app.use(ensureCsrfToken);
app.use(express.json({ limit: '16kb' }));
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public')));
app.use(requestLogger);

app.get('/health', getHealth);
app.get('/ready', getReadiness);

app.use('/admin', authRoutes);
app.use('/', webRoutes);
app.use('/api', apiRoutes);
app.use('/api', chatRoutes);

app.use(errorHandler);

if (require.main === module) {
  const server = app.listen(port, () => {
    console.log(`SSR is running at http://localhost:${port}`);
    startAssessmentWorker().catch((error) => {
      if (error && ['42P01', '42703'].includes(error.code)) {
        console.warn(
          'Assessment worker is disabled: apply database/migrations/002_add_assessment_queue.sql first.'
        );
      } else {
        console.error('Assessment worker could not start:', error.message);
        if (process.env.NODE_ENV !== 'production' && error && error.stack) {
          console.error(error.stack);
        }
      }
    });
    try {
      startTelegramBot();
    } catch (error) {
      console.error('Telegram bot could not start:', error.message);
    }
  });
  process.on('SIGTERM', () => {
    stopTelegramBot().catch(() => {});
    server.close();
  });
}

module.exports = app;
