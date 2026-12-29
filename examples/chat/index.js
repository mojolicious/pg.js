import mojo from '@mojojs/core';
import Pg from '@mojojs/pg';

export const app = mojo();

app.onStart(async app => {
  if (app.models.pg === undefined) app.models.pg = new Pg('postgresql://postgres@127.0.0.1:5432/postgres');
});

app.get('/', ctx => ctx.render({inline: chatTemplate}));

app.websocket('/channel', async ctx => {
  const {pubsub} = ctx.models.pg;
  const ws = await ctx.accept();
  const ac = new AbortController();
  ws.on('close', () => ac.abort());

  // Forward messages from the browser to PostgreSQL
  ws.on('message', message => pubsub.notify('mojochat', message));

  // Forward messages from PostgreSQL to the browser
  const sub = await pubsub.subscribe('mojochat', {signal: ac.signal});
  for await (const message of sub) await ws.send(message);
});

app.start();

const chatTemplate = `
<!DOCTYPE html>
<html>
  <head>
    <title>Chat</title>
  </head>
  <body>
    <form onsubmit="sendChat(this.children[0]); return false"><input></form>
    <div id="log"></div>
    <script>
      const ws = new WebSocket('<%= ctx.urlFor('channel') %>');
      ws.onmessage = event => {
        document.getElementById('log').appendChild(document.createElement('p')).textContent = event.data;
      };
      function sendChat(input) {
        ws.send(input.value);
        input.value = '';
      }
    </script>
  </body>
</html>
`;
