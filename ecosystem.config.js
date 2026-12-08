module.exports = {
  apps: [
    {
      name: 'bot-am-nhac',
      script: 'index.js',
      cwd: __dirname,
      env: {
        NODE_ENV: 'production',
        PATH: `/data/data/com.termux/files/usr/bin:${process.env.PATH || ''}`,
      },
    },
  ],
};