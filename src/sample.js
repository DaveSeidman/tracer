const sanFrancisco = { city: 'San Francisco', region: 'California', country: 'US', lat: 37.7749, lng: -122.4194 }
const losAngeles = { city: 'Los Angeles', region: 'California', country: 'US', lat: 34.0522, lng: -118.2437 }
const denver = { city: 'Denver', region: 'Colorado', country: 'US', lat: 39.7392, lng: -104.9903 }
const chicago = { city: 'Chicago', region: 'Illinois', country: 'US', lat: 41.8781, lng: -87.6298 }
const ashburn = { city: 'Ashburn', region: 'Virginia', country: 'US', lat: 39.0438, lng: -77.4874 }
const newYork = { city: 'New York', region: 'New York', country: 'US', lat: 40.7128, lng: -74.006 }

export const sample = {
  host: 'cloudflare.com',
  destination: '104.16.132.229',
  example: true,
  reached: true,
  source: sanFrancisco,
  hops: [
    { number: 1, ip: '192.168.1.1', latency: 1.2, status: 'private', location: null },
    { number: 2, ip: '100.64.0.1', latency: 4.8, status: 'private', location: null },
    { number: 3, ip: '198.51.100.9', latency: 11.4, status: 'public', location: losAngeles },
    { number: 4, ip: '198.51.100.24', latency: 23.6, status: 'public', location: denver },
    { number: 5, ip: '203.0.113.18', latency: 32.1, status: 'public', location: chicago },
    { number: 6, ip: null, latency: null, status: 'timeout', location: null },
    { number: 7, ip: '203.0.113.74', latency: 49.3, status: 'public', location: ashburn },
    { number: 8, ip: '104.16.132.229', latency: 52.8, status: 'public', location: newYork },
  ],
}
