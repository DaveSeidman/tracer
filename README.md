# Route Atlas

Route Atlas plots the hops from your computer to a website on an interactive React Three Fiber globe.

[Open the GitHub Pages demo](https://daveseidman.github.io/tracer/). The hosted demo shows an illustrative route. To run live traces from your computer, use the local app.

## Run locally

Use Node.js 22.12 or newer. On macOS and Linux, the app uses `traceroute` from the local system. Linux users may need to install it with their package manager. On Windows it uses `tracert.exe`.

```sh
npm install
npm run dev
```

Open http://127.0.0.1:5173. The globe turns slowly while idle, pauses during manual orbiting, and holds its view while a route is displayed. Select **Example route** to see a sample or clear the current route with the **Clear route** button. Enter a hostname, website URL, or public IPv4 address and select **Trace route** to run a live trace. Drag the globe to rotate, use the zoom buttons, and select a marker or a hop to highlight it.

To run the production build locally, use `npm run build` followed by `npm start`.

## Route data

The local Node server resolves the website to a public IPv4 destination and runs up to 24 hops. Arrows and a moving dot show the probes traveling outward from the computer running the app toward the resolved destination IP. RTT measures a probe and its reply. Routing may differ in the opposite direction, and some routers may decline to reply.

The server sends public hop IPs to [IP Whois](https://ipwho.is/) for approximate locations. It also uses that service to estimate the origin from the connection's public IP. The route list includes responding hops. Dashed arcs span replies without a mapped location. Timeouts leave gaps in the route. Map geometry comes from [Natural Earth](https://www.naturalearthdata.com/) via World Atlas.

## Publish the GitHub Pages demo

With GitHub Pages configured to publish from the root of the `gh-pages` branch, run `npm run deploy:pages` from a checkout with write access to the repository. The deployment script builds the static demo and pushes it to that branch.
