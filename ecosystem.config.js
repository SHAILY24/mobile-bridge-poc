module.exports = {
  apps: [
    {
      name: 'mobile-bridge-backend',
      script: 'uv',
      args: 'run uvicorn src.main:app --host 127.0.0.1 --port 13760',
      cwd: './backend',
      interpreter: 'none',
      autorestart: true,
      max_restarts: 10,
      restart_delay: 5000,
      env: {
        PATH: process.env.PATH,
      },
    },
  ],
};
