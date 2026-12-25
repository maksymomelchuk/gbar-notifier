// Safety net for unexpected crashes: after 10 restarts that each lived under 5 minutes,
// PM2 stops the app instead of restarting it forever (every startup may log in to GBar).
module.exports = {
  apps: [
    {
      name: 'gbar-notifier',
      script: 'dist/index.js',
      min_uptime: '5m',
      max_restarts: 10,
      restart_delay: 30000,
      time: true,
    },
    // The schedule app for the phone. Never talks to GBar, so restarting it is harmless.
    {
      name: 'gbar-app',
      script: 'dist/app/index.js',
      node_args: '--max-old-space-size=64',
      exp_backoff_restart_delay: 1000,
      time: true,
    },
  ],
};
