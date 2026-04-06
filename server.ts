import express from "express";
import cors from "cors";
import { createServer as createViteServer } from "vite";
import path from "path";
import { fileURLToPath } from "url";
import dotenv from "dotenv";
import { createServer } from "http";
import { Server } from "socket.io";

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const httpServer = createServer(app);
  const io = new Server(httpServer, {
    cors: {
      origin: "*",
      methods: ["GET", "POST"]
    }
  });
  const PORT = 3000;

  app.use(cors());
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true, limit: '10mb' }));

  const getPreciseTimestamp = (dateInput?: any) => {
    const now = dateInput ? new Date(dateInput) : new Date();
    // Fallback to current time if invalid date
    const validDate = isNaN(now.getTime()) ? new Date() : now;
    
    const year = validDate.getFullYear();
    const month = String(validDate.getMonth() + 1).padStart(2, '0');
    const day = String(validDate.getDate()).padStart(2, '0');
    const hours = String(validDate.getHours()).padStart(2, '0');
    const minutes = String(validDate.getMinutes()).padStart(2, '0');
    const seconds = String(validDate.getSeconds()).padStart(2, '0');
    const ms = String(validDate.getMilliseconds()).padStart(3, '0');
    return `${year}-${month}-${day} ${hours}:${minutes}:${seconds}.${ms}`;
  };

  // Server-side buffer for ESP32 data to ensure no data loss even if dashboard is closed
  const serverSideBuffer: Map<string, any[]> = new Map();
  const serverSideLastTimestamps: Map<string, Record<string, number>> = new Map();
  const BUFFER_FLUSH_INTERVAL = 10000; // 10 seconds

  // Periodic flush of server-side buffer
  if (process.env.NODE_ENV !== 'production' || process.env.VERCEL !== '1') {
    setInterval(async () => {
      if (serverSideBuffer.size === 0) return;

      console.log(`🕒 [SERVER-SYNC] Checking server-side buffers for ${serverSideBuffer.size} vehicles...`);

      for (const [vehicleId, frames] of serverSideBuffer.entries()) {
        if (frames.length === 0) continue;

        try {
          console.log(`📡 [SERVER-SYNC] Flushing ${frames.length} frames for ${vehicleId}...`);
          
          const lastFrame = frames[frames.length - 1];
          const folderId = lastFrame.folderId || process.env.GOOGLE_DRIVE_FOLDER_ID || "1FtWJBFS9MiJB7y5pYf8PWCky0rkGFXce";

          await forwardToGoogleSheets({
            vehicleId: vehicleId,
            folderId: folderId,
            isRawData: true,
            data: frames.map(f => ({
              timestamp: getPreciseTimestamp(f.timestamp),
              canId: f.canId || f.id || "0x7FF",
              dlc: f.dlc || 8,
              b0: f.b0 || "00", b1: f.b1 || "00", b2: f.b2 || "00", b3: f.b3 || "00",
              b4: f.b4 || "00", b5: f.b5 || "00", b6: f.b6 || "00", b7: f.b7 || "00",
              cycleTime: f.cycleTime || "-",
              latitude: f.latitude || f.lat || null,
              longitude: f.longitude || f.lng || null,
              speed: f.speed || null,
              altitude: f.altitude || null
            }))
          });

          console.log(`✅ [SERVER-SYNC] Successfully flushed ${frames.length} frames for ${vehicleId}`);
          serverSideBuffer.set(vehicleId, []); 
        } catch (error: any) {
          console.error(`❌ [SERVER-SYNC] Failed to flush buffer for ${vehicleId}:`, error.message);
          if (frames.length > 5000) {
            console.warn(`⚠️ [SERVER-SYNC] Buffer too large for ${vehicleId}, dropping oldest frames.`);
            serverSideBuffer.set(vehicleId, frames.slice(-5000));
          }
        }
      }
    }, BUFFER_FLUSH_INTERVAL);
  }

  // WebSocket connection handling
  if (process.env.VERCEL !== '1') {
    io.on("connection", (socket) => {
      console.log("✅ Client connected to telematics stream:", socket.id);
      console.log("Transport used:", socket.conn.transport.name);
      
      socket.on("error", (error) => {
        console.error("❌ Socket error for client", socket.id, ":", error);
      });

      socket.on("disconnect", (reason) => {
        console.log("❌ Client disconnected:", socket.id, "Reason:", reason);
      });
    });
  }

  // Helper to get descriptive error messages based on status code
  const getStatusErrorMessage = (status: number, target: string) => {
    switch (status) {
      case 401: return `Unauthorized: Check your API keys or credentials for ${target}.`;
      case 403: return `Forbidden: Access to ${target} was denied. Check permissions.`;
      case 404: return `Not Found: The endpoint at ${target} could not be reached.`;
      case 429: return `Too Many Requests: You are being rate-limited by ${target}.`;
      case 500: return `Server Error: ${target} is experiencing internal issues.`;
      case 502: case 503: case 504: return `Gateway Error: ${target} is currently unavailable or timed out.`;
      default: return `${target} returned an error (Status ${status}).`;
    }
  };

    const forwardToGoogleSheets = async (telematicsData: any, retryCount = 0) => {
      let googleSheetUrl = (process.env.GOOGLE_SHEET_URL || "").trim();
      const defaultUrl = "https://script.google.com/macros/s/AKfycbyhk2CR5S_CWv_9T_PaKORcm55uPKgtZ2BjBQM_eeT31IU5Zwo2SHNUkAQyQKdnDyhGQQ/exec";

      // If the env URL is empty or is a spreadsheet viewer URL, use the default Apps Script URL
      if (!googleSheetUrl || googleSheetUrl.includes("docs.google.com/spreadsheets")) {
        googleSheetUrl = defaultUrl;
      }

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 90000); // 90s timeout for larger batches

      try {
        const response = await fetch(googleSheetUrl, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Accept": "application/json"
          },
          body: JSON.stringify(telematicsData),
          redirect: 'follow',
          signal: controller.signal
        });

        clearTimeout(timeoutId);
        const responseText = await response.text();
        
        let parsedData: any = null;
        try {
          parsedData = JSON.parse(responseText);
        } catch (e) {}

        if (parsedData && parsedData.result === "error") {
          throw new Error(`Apps Script Error: ${parsedData.message}`);
        }

        if (!response.ok) {
          throw new Error(`HTTP Error ${response.status}`);
        }

        return { success: true, data: parsedData || responseText };
      } catch (error: any) {
        clearTimeout(timeoutId);
        
        // Retry logic for network errors or timeouts (up to 2 times)
        if (retryCount < 2) {
          console.warn(`⚠️ [BRIDGE] Sync failed, retrying (${retryCount + 1}/2)... Error: ${error.message}`);
          await new Promise(resolve => setTimeout(resolve, 2000));
          return forwardToGoogleSheets(telematicsData, retryCount + 1);
        }
        
        throw error;
      }
    };

  // Health check endpoint
  app.get("/api/health", (req, res) => {
    res.json({ status: "ok", timestamp: getPreciseTimestamp() });
  });

  // API Endpoint for ESP32 to send CAN data
  app.post("/api/telematics", async (req, res) => {
    const canData = req.body;
    const shouldSync = req.query.sync === 'true' || canData.sync === true;
    
    // Basic validation for ESP32 payload
    if (!canData || !canData.vehicleId) {
      return res.status(400).json({ status: "error", message: "vehicleId is required" });
    }

    console.log(`📥 [ESP32] Received CAN data from ${canData.vehicleId} (Sync: ${shouldSync})`);
    
    // Calculate cycleTime if missing
    const vId = canData.vehicleId;
    const now = Date.now();
    if (!serverSideLastTimestamps.has(vId)) {
      serverSideLastTimestamps.set(vId, {});
    }
    const vehicleLastTs = serverSideLastTimestamps.get(vId)!;
    
    // If it's a batch of data, process each entry
    if (Array.isArray(canData.data)) {
      canData.data = canData.data.map((f: any) => {
        const id = f.canId || f.id || "0x7FF";
        const lastTs = vehicleLastTs[id] || 0;
        const cycleTime = f.cycleTime || (lastTs ? Math.round(now - lastTs) : undefined);
        vehicleLastTs[id] = now;
        return {
          ...f,
          // Always re-format timestamp to ensure YYYY-MM-DD HH:mm:ss.SSS
          timestamp: getPreciseTimestamp(f.timestamp),
          cycleTime: cycleTime
        };
      });
    } else {
      const id = canData.canId || canData.id || "0x7FF";
      const lastTs = vehicleLastTs[id] || 0;
      if (!canData.cycleTime && lastTs) {
        canData.cycleTime = Math.round(now - lastTs);
      }
      vehicleLastTs[id] = now;
      // Always re-format timestamp to ensure YYYY-MM-DD HH:mm:ss.SSS
      canData.timestamp = getPreciseTimestamp(canData.timestamp);
    }

    // Broadcast to all connected dashboard clients
    io.emit("telematics_update", canData);

    // Add to server-side buffer for guaranteed logging
    if (!serverSideBuffer.has(vId)) {
      serverSideBuffer.set(vId, []);
    }
    const buffer = serverSideBuffer.get(vId)!;
    if (Array.isArray(canData.data)) {
      buffer.push(...canData.data);
    } else {
      buffer.push(canData);
    }
    
    // Safety cap for individual vehicle buffer
    if (buffer.length > 10000) {
      console.warn(`⚠️ [SERVER] Buffer for ${vId} exceeded 10000 frames, trimming.`);
      serverSideBuffer.set(vId, buffer.slice(-10000));
    }

    if (shouldSync) {
      try {
        await forwardToGoogleSheets(canData);
        console.log(`✅ [ESP32] Data synced to Google Sheets for ${canData.vehicleId}`);
      } catch (error: any) {
        console.error(`❌ [ESP32] Failed to sync to Google Sheets:`, error.message);
        // We don't fail the whole request, but we inform the client
        return res.json({ 
          status: "partial_success", 
          message: "Data broadcasted, but Google Sheets sync failed.",
          error: error.message 
        });
      }
    }

    res.json({ status: "success", message: "Data broadcasted to dashboard" + (shouldSync ? " and synced to Google Sheets" : "") });
  });

  // API Endpoint to send data to Google Sheets via Apps Script Web App
  app.post("/api/google-sheets", async (req, res) => {
    console.log(`📡 [BRIDGE] Received request for /api/google-sheets (Payload: ${JSON.stringify(req.body).length} bytes)`);
    const telematicsData = req.body;

    if (!telematicsData || (!telematicsData.vehicleId && !telematicsData.data)) {
      return res.status(400).json({
        status: "error",
        message: "Invalid telematics data. 'vehicleId' or 'data' is required."
      });
    }

    try {
      const result = await forwardToGoogleSheets(telematicsData);
      res.json({ 
        status: "success", 
        message: "Data successfully appended to Google Spreadsheet!",
        details: result.data,
        sheet: result.data?.sheet || telematicsData.sheetName || "Default"
      });
    } catch (error: any) {
      console.error("❌ Error forwarding to Google Sheets:", error);
      res.status(500).json({ 
        status: "error", 
        message: error.message || "Failed to connect to Google Sheets."
      });
    }
  });

  // API Endpoint for CAN synchronization (Alias for google-sheets)
  app.post("/api/telematics-sync", async (req, res) => {
    console.log(`📡 [BRIDGE] Received request for /api/telematics-sync (Payload: ${JSON.stringify(req.body).length} bytes)`);
    const telematicsData = req.body;

    try {
      const result = await forwardToGoogleSheets(telematicsData);
      res.json({ 
        status: "success", 
        message: "CAN data successfully synced to Google Drive!",
        details: result.data
      });
    } catch (error: any) {
      console.error("❌ Error syncing CAN data:", error);
      res.status(500).json({ 
        status: "error", 
        message: error.message || "Failed to sync CAN data to Google Drive."
      });
    }
  });

  // API Endpoint to receive data (for testing or as a final destination)
  app.post("/api/receive", (req, res) => {
    const data = req.body;
    console.log("📥 [RECEIVER] Received telematics data:", data.vehicleId);
    res.json({ status: "success", received: true, timestamp: getPreciseTimestamp() });
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  if (process.env.VERCEL !== "1") {
    httpServer.listen(PORT, "0.0.0.0", () => {
      console.log(`Server running on http://localhost:${PORT}`);
    });
  }

  return app;
}

const appPromise = startServer();
export default appPromise;
