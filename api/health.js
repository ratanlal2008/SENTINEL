export default function handler(req, res) {
  return res.status(200).json({
    status: "online",
    service: "SENTINEL AI Backend",
    timestamp: new Data().tolSOstring()
  })
}
