import { createServer } from 'node:http'
import { traceMiddleware } from './trace.js'

const origin = 'https://daveseidman.github.io'
const port = Number(process.env.PORT || 10000)

createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('ok')
    return
  }

  traceMiddleware(req, res, () => {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('Not found')
  }, { origin })
}).listen(port, '0.0.0.0', () => console.log('Route Atlas trace API listening on port ' + port))
