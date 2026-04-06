import React, { useState, useEffect, Component, ReactNode, ErrorInfo, useRef } from "react";
import { GoogleGenAI } from "@google/genai";
import { 
  Car, 
  Activity, 
  Battery, 
  Fuel, 
  MapPin, 
  Power, 
  Send, 
  AlertTriangle, 
  CheckCircle2,
  BrainCircuit,
  Loader2,
  Wifi,
  WifiOff,
  Bluetooth,
  Upload,
  FileText,
  Play,
  Pause,
  Square,
  Clock,
  Terminal,
  Code2,
  Copy,
  Cloud,
  CloudOff,
  RefreshCw,
  Database
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { io, Socket } from "socket.io-client";

// Initialize Gemini API
const genAI = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY || "" });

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

interface TelematicsData {
  vehicleId: string;
  speed: number;
  soc: number; // State of Charge (%)
  range: number; // Estimated Range (km)
  voltage: number; // Battery Voltage (V)
  current: number; // Battery Current (A)
  latitude: number;
  longitude: number;
  motorStatus: "on" | "off";
  chargingStatus: "charging" | "discharging" | "idle";
  timestamp: string;
}

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

// Error Boundary Component
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error("Uncaught error:", error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#0a0a0a] text-white flex items-center justify-center p-4">
          <div className="max-w-md w-full bg-white/5 border border-red-500/20 rounded-2xl p-8 text-center">
            <AlertTriangle className="w-12 h-12 text-red-500 mx-auto mb-4" />
            <h1 className="text-xl font-bold mb-2">Something went wrong</h1>
            <p className="text-white/60 text-sm mb-6">
              {this.state.error?.message || "An unexpected error occurred."}
            </p>
            <button 
              onClick={() => window.location.reload()}
              className="bg-blue-600 hover:bg-blue-700 text-white font-semibold py-2 px-6 rounded-lg transition-all"
            >
              Reload Application
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

interface CanFrame {
  id: string;
  dlc: number;
  data: string;
  timestamp: string;
  raw: string;
  source?: string;
  cycleTime?: number;
}

export default function App() {
  const [view, setView] = useState<"intro" | "options" | "bridge" | "esp_setup" | "esp_dashboard">("intro");
  const [data, setData] = useState<TelematicsData>({
    vehicleId: "EV-2001",
    speed: 45,
    soc: 85,
    range: 320,
    voltage: 400,
    current: -15,
    latitude: 12.9716,
    longitude: 77.5946,
    motorStatus: "on",
    chargingStatus: "discharging",
    timestamp: getPreciseTimestamp(),
  });

  const [analysis, setAnalysis] = useState<string | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isSendingToSheet, setIsSendingToSheet] = useState(false);
  const [status, setStatus] = useState<{ type: "success" | "error" | "loading"; message: string; url?: string; details?: any } | null>(null);
  const [isConnected, setIsConnected] = useState(false);
  const [csvData, setCsvData] = useState<TelematicsData[]>([]);
  const [csvFileName, setCsvFileName] = useState<string | null>(null);
  const [isGettingLocation, setIsGettingLocation] = useState(false);
  const [lastEspUpdate, setLastEspUpdate] = useState<number | null>(null);
  const [loggingStatus, setLoggingStatus] = useState<"idle" | "running" | "paused">("idle");
  const dataRef = useRef(data);

  // Update dataRef whenever data changes
  useEffect(() => {
    dataRef.current = data;
  }, [data]);

  const [currentCsvIndex, setCurrentCsvIndex] = useState(0);
  const [loggingInterval, setLoggingInterval] = useState(5000); // 5 seconds default
  const [canTrace, setCanTrace] = useState<CanFrame[]>([]);
  const [isBluetoothSupported, setIsBluetoothSupported] = useState(false);
  const [isBluetoothConnected, setIsBluetoothConnected] = useState(false);
  const [bleDevice, setBleDevice] = useState<any>(null);
  const [bleCharacteristic, setBleCharacteristic] = useState<any>(null);
  const [serialPort, setSerialPort] = useState<any>(null);
  const [serialReader, setSerialReader] = useState<any>(null);
  const [isSerialConnected, setIsSerialConnected] = useState(false);
  const [isSerialSupported, setIsSerialSupported] = useState(false);
  const [lastRawMessage, setLastRawMessage] = useState<string | null>(null);
  const [baudRate, setBaudRate] = useState(115200);
  const [isPcanMode, setIsPcanMode] = useState(false);
  const [pcanPaste, setPcanPaste] = useState("");
  const [googleDriveFolderId, setGoogleDriveFolderId] = useState(() => localStorage.getItem("googleDriveFolderId") || "1FtWJBFS9MiJB7y5pYf8PWCky0rkGFXce");
  const [googleDriveFileName, setGoogleDriveFileName] = useState(() => localStorage.getItem("googleDriveFileName") || "EV-2001");
  const [vehicleNo, setVehicleNo] = useState(() => localStorage.getItem("vehicleNo") || "EV-2001");
  const [lastSyncTime, setLastSyncTime] = useState<number | null>(null);
  const [googleApiKey, setGoogleApiKey] = useState(() => localStorage.getItem("googleApiKey") || "");
  const [googleSheetId, setGoogleSheetId] = useState(() => localStorage.getItem("googleSheetId") || "1A2B3C4D5E6F7G8H9I0J1K2L3M4N5O6P7");
  const [googleSheetName, setGoogleSheetName] = useState(() => localStorage.getItem("googleSheetName") || "CAN_Log");

  useEffect(() => {
    localStorage.setItem("googleDriveFolderId", googleDriveFolderId);
    localStorage.setItem("googleDriveFileName", googleDriveFileName);
    localStorage.setItem("vehicleNo", vehicleNo);
    localStorage.setItem("googleApiKey", googleApiKey);
    localStorage.setItem("googleSheetId", googleSheetId);
    localStorage.setItem("googleSheetName", googleSheetName);
  }, [googleDriveFolderId, googleDriveFileName, vehicleNo, googleApiKey, googleSheetId, googleSheetName]);

  const lastTimestampsRef = useRef<Record<string, number>>({});
  const serialPortRef = useRef<any>(null);

  useEffect(() => {
    setIsBluetoothSupported('bluetooth' in navigator);
    setIsSerialSupported('serial' in navigator);

    const handleConnect = (event: any) => {
      console.log("Serial port connected:", event.port);
    };

    const handleDisconnect = (event: any) => {
      console.log("Serial port disconnected:", event.port);
      if (serialPortRef.current === event.port) {
        disconnectSerial(true);
      }
    };

    if ('serial' in navigator) {
      (navigator as any).serial.addEventListener('connect', handleConnect);
      (navigator as any).serial.addEventListener('disconnect', handleDisconnect);
    }

    return () => {
      if ('serial' in navigator) {
        (navigator as any).serial.removeEventListener('connect', handleConnect);
        (navigator as any).serial.removeEventListener('disconnect', handleDisconnect);
      }
    };
  }, []);

  const connectSerial = async () => {
    if (!isSerialSupported) {
      setStatus({ type: "error", message: "Web Serial is not supported in this browser." });
      return;
    }

    try {
      const port = await (navigator as any).serial.requestPort();
      await port.open({ baudRate: baudRate });
      
      setSerialPort(port);
      serialPortRef.current = port;
      setIsSerialConnected(true);
      setStatus({ type: "success", message: `Connected to Serial @ ${baudRate} bps` });
      setView("esp_dashboard");

      // Send ID? command upon connection
      await sendSerialCommand("ID?", port);

      readSerialLoop(port);
    } catch (error: any) {
      console.error('Serial Error:', error);
      setStatus({ type: "error", message: `Serial connection failed: ${error.message}` });
    }
  };

  const sendSerialCommand = async (command: string, portOverride?: any) => {
    const port = portOverride || serialPortRef.current;
    if (!port || !port.writable) return;

    const writer = port.writable.getWriter();
    const encoder = new TextEncoder();
    try {
      await writer.write(encoder.encode(command + "\n"));
    } catch (error) {
      console.error("Serial Write Error:", error);
    } finally {
      try {
        writer.releaseLock();
      } catch (e) {
        // Ignore
      }
    }
  };

  const readSerialLoop = async (port: any) => {
    const textDecoder = new TextDecoderStream();
    const readableStreamClosed = port.readable.pipeTo(textDecoder.writable);
    const reader = textDecoder.readable.getReader();
    setSerialReader(reader);

    try {
      let buffer = "";
      while (true) {
        try {
          const { value, done } = await reader.read();
          if (done) break;
          
          buffer += value;
          const lines = buffer.split('\n');
          buffer = lines.pop() || "";

          lines.forEach(line => {
            processIncomingSerialData(line.trim());
          });
        } catch (readError: any) {
          if (readError.name === 'BreakError' || readError.name === 'BufferOverrunError') {
            console.warn('Serial minor error, continuing...', readError.name);
            continue;
          }
          throw readError;
        }
      }
    } catch (error: any) {
      console.error('Read Error:', error);
      const errorMsg = error.message?.toLowerCase() || "";
      
      // Handle "The device has been lost" or "Device disconnected"
      if (error.name === 'NetworkError' || 
          errorMsg.includes('lost') || 
          errorMsg.includes('disconnected') || 
          errorMsg.includes('device') ||
          error.name === 'NotFoundError') {
        
        console.warn("🔌 Serial Hardware Disconnected.");
        disconnectSerial(true);
      } else {
        setStatus({ type: "error", message: `Serial Error: ${error.message}` });
      }
    } finally {
      try {
        reader.releaseLock();
      } catch (e) {
        // Ignore
      }
      setSerialReader(null);
    }
  };

  const [isSyncingCan, setIsSyncingCan] = useState(false);
  const isSyncingCanRef = useRef(false);
  const isCurrentlySyncingRef = useRef(false);

  useEffect(() => {
    isSyncingCanRef.current = isSyncingCan;
  }, [isSyncingCan]);

  const canSyncBufferRef = useRef<CanFrame[]>([]);
  const [bufferCount, setBufferCount] = useState(0);

  // Periodically update the UI counter to avoid excessive re-renders
  useEffect(() => {
    const interval = setInterval(() => {
      setBufferCount(canSyncBufferRef.current.length);
    }, 500);
    return () => clearInterval(interval);
  }, []);

  // Effect to continuously watch and update live location
  useEffect(() => {
    if (!navigator.geolocation) {
      console.warn("Geolocation is not supported by this browser.");
      return;
    }

    const watchId = navigator.geolocation.watchPosition(
      (position) => {
        setData((prev) => ({
          ...prev,
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          timestamp: getPreciseTimestamp(),
        }));
        console.log(`📍 [LOCATION] Live update: ${position.coords.latitude}, ${position.coords.longitude}`);
      },
      (error) => {
        console.error("❌ Geolocation watch error:", error);
      },
      {
        enableHighAccuracy: true,
        timeout: 10000,
        maximumAge: 0,
      }
    );

    return () => navigator.geolocation.clearWatch(watchId);
  }, []);

  // Effect to handle buffered CAN sync to Google Sheets
  useEffect(() => {
    if (!isSyncingCan) {
      canSyncBufferRef.current = [];
      return;
    }

    const syncInterval = setInterval(async () => {
      if (canSyncBufferRef.current.length === 0 || isCurrentlySyncingRef.current) return;

      if (!googleDriveFolderId) {
        setStatus({ type: "error", message: "Please enter a Google Drive Folder ID before syncing." });
        return;
      }

      // Don't even try if the browser is offline
      if (!navigator.onLine) {
        setStatus({ type: "error", message: "Browser is offline. Waiting for connection..." });
        return;
      }

      try {
        isCurrentlySyncingRef.current = true;
        
        // Increased batch size to 500 for better throughput
        const BATCH_SIZE = 500;
        const framesToSync = canSyncBufferRef.current.slice(0, BATCH_SIZE);
        
        if (framesToSync.length === 0) {
          isCurrentlySyncingRef.current = false;
          return;
        }
        
        console.log(`📡 [SYNC] Syncing ${framesToSync.length} frames. Buffer: ${canSyncBufferRef.current.length}`);

        // Retry logic for fetch
        let response;
        let retries = 3;
        while (retries > 0) {
          try {
            // Use the backend bridge if no API key is provided (Standard for this app)
            if (!googleApiKey) {
              const controller = new AbortController();
              const timeoutId = setTimeout(() => controller.abort(), 70000); // 70s timeout

              response = await fetch("/api/telematics-sync", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  folderId: googleDriveFolderId,
                  fileName: vehicleNo, // Force vehicleNo
                  vehicleId: vehicleNo, // Force vehicleNo
                  isRawData: true,
                  latitude: dataRef.current.latitude,
                  longitude: dataRef.current.longitude,
                  data: framesToSync.map(f => {
                    const bytes = f.data.split(' ');
                    return {
                      timestamp: f.timestamp,
                      canId: f.id,
                      dlc: f.dlc,
                      b0: bytes[0] || '00',
                      b1: bytes[1] || '00',
                      b2: bytes[2] || '00',
                      b3: bytes[3] || '00',
                      b4: bytes[4] || '00',
                      b5: bytes[5] || '00',
                      b6: bytes[6] || '00',
                      b7: bytes[7] || '00',
                      cycleTime: f.cycleTime || '-'
                    };
                  })
                }),
                signal: controller.signal
              });
              clearTimeout(timeoutId);
            } else {
              // Legacy support for direct Google Sheets API if an API key is provided
              console.log("🔗 Using direct Google Sheets API...");
              const range = `${googleSheetName}!A:F`;
              const url = `https://sheets.googleapis.com/v4/spreadsheets/${googleSheetId}/values/${range}:append?valueInputOption=USER_ENTERED&key=${googleApiKey}`;
              
              response = await fetch(url, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  values: framesToSync.map(f => [
                    f.timestamp,
                    f.id,
                    f.dlc,
                    f.data,
                    f.cycleTime || '-',
                    f.source || 'ESP32'
                  ])
                })
              });
            }
            
            if (response.ok) break;
            else throw new Error(`HTTP Error ${response.status}`);
          } catch (e: any) {
            retries--;
            if (retries === 0) throw e;
            console.warn(`⚠️ [SYNC] Sync failed, retrying... (${retries} retries left):`, e.message);
            await new Promise(r => setTimeout(r, 2000));
          }
        }

        if (response && response.ok) {
          await response.text(); // Consume the success response body
          
          // Success: Remove synced frames from buffer
          canSyncBufferRef.current = canSyncBufferRef.current.slice(framesToSync.length);
          
          setLastSyncTime(Date.now());
          setStatus({ type: "success", message: `Synced ${framesToSync.length} frames. Buffer: ${canSyncBufferRef.current.length}` });
        } else {
          throw new Error("Failed to sync after retries");
        }
      } catch (error: any) {
        console.error("CAN Sync Error:", error);
        // More robust error detection for "Failed to fetch" or "NetworkError"
        const isNetworkError = error.message?.toLowerCase().includes("fetch") || 
                              error.name === "NetworkError" || 
                              error.message?.includes("lost");
        
        const msg = isNetworkError 
          ? "Reconnecting to Cloud... (Retrying in 5s)" 
          : `CAN Sync Failed: ${error.message}`;
        setStatus({ type: "error", message: msg });
      } finally {
        isCurrentlySyncingRef.current = false;
      }
    }, 5000); // Sync every 5 seconds for maximum stability
    
    return () => clearInterval(syncInterval);
  }, [isSyncingCan, googleDriveFolderId, googleDriveFileName, googleApiKey, vehicleNo, data.vehicleId]);

  const processIncomingSerialData = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    setLastRawMessage(trimmed);
    
    // 1. Handle PCAN-View space-separated format: 110 36.254 DT 18FF0360 Rx 8 00 00 00 00 00 00 00 00
    // Or: 1) 36.254 1 18FF0360 Rx 8 00 00 00 00 00 00 00 00
    const spaceParts = trimmed.split(/\s+/);
    if (spaceParts.length >= 7 && (spaceParts.includes("Rx") || spaceParts.includes("Tx"))) {
      const rxIndex = spaceParts.indexOf("Rx") !== -1 ? spaceParts.indexOf("Rx") : spaceParts.indexOf("Tx");
      const id = spaceParts[rxIndex - 1];
      const dlc = parseInt(spaceParts[rxIndex + 1]);
      const dataBytes = spaceParts.slice(rxIndex + 2, rxIndex + 2 + dlc);
      
      // Try to extract hardware timestamp (usually the second or third part)
      const hwTimestampStr = spaceParts[1] && !isNaN(parseFloat(spaceParts[1])) ? spaceParts[1] : null;
      const hwTimestamp = hwTimestampStr ? parseFloat(hwTimestampStr) * 1000 : Date.now(); // Convert to ms if it's PCAN seconds
      
      const lastTs = lastTimestampsRef.current[id] || 0;
      const cycleTime = lastTs ? Math.round(hwTimestamp - lastTs) : undefined;
      lastTimestampsRef.current[id] = hwTimestamp;

      const newFrame: CanFrame = {
        id: id.startsWith('0x') ? id.toUpperCase() : `0x${id.toUpperCase()}`,
        dlc: dlc,
        data: dataBytes.map(b => b.toUpperCase()).join(' '),
        timestamp: getPreciseTimestamp(),
        raw: trimmed,
        source: 'PCAN',
        cycleTime: cycleTime
      };

      setCanTrace(prev => [newFrame, ...prev].slice(0, 50));
      if (isSyncingCanRef.current) {
        canSyncBufferRef.current.push(newFrame);
        // Cap buffer at 5000 frames to prevent memory issues
        if (canSyncBufferRef.current.length > 5000) {
          canSyncBufferRef.current.shift();
        }
      }
      setLastEspUpdate(Date.now());

      // Basic decoding for speed (example)
      const cleanId = id.replace('0x', '').toLowerCase();
      if (cleanId === '18ff0360' || cleanId === '123' || cleanId === '10281050') {
        const speedVal = parseInt(dataBytes[0], 16);
        setData(prev => ({ ...prev, speed: speedVal }));
      }
      return;
    }

    // 2. Handle SLCAN / LAWICEL format: t12380011223344556677 or T18FF036080011223344556677
    if ((trimmed.startsWith('t') || trimmed.startsWith('T')) && trimmed.length >= 5) {
      const isExtended = trimmed.startsWith('T');
      const idLen = isExtended ? 8 : 3;
      const id = trimmed.substring(1, 1 + idLen);
      const dlc = parseInt(trimmed.substring(1 + idLen, 2 + idLen));
      const dataHex = trimmed.substring(2 + idLen, 2 + idLen + (dlc * 2));
      
      const dataBytes = [];
      for (let i = 0; i < dataHex.length; i += 2) {
        dataBytes.push(dataHex.substring(i, i + 2));
      }

      const lastTs = lastTimestampsRef.current[id] || 0;
      const now = Date.now();
      const cycleTime = lastTs ? Math.round(now - lastTs) : undefined;
      lastTimestampsRef.current[id] = now;

      const newFrame: CanFrame = {
        id: `0x${id.toUpperCase()}`,
        dlc: dlc,
        data: dataBytes.map(b => b.toUpperCase()).join(' '),
        timestamp: getPreciseTimestamp(),
        raw: trimmed,
        source: 'SLCAN',
        cycleTime: cycleTime
      };

      setCanTrace(prev => [newFrame, ...prev].slice(0, 50));
      if (isSyncingCanRef.current) {
        canSyncBufferRef.current.push(newFrame);
        // Cap buffer at 5000 frames to prevent memory issues
        if (canSyncBufferRef.current.length > 5000) {
          canSyncBufferRef.current.shift();
        }
      }
      setLastEspUpdate(Date.now());

      const cleanId = id.toLowerCase();
      if (cleanId === '18ff0360' || cleanId === '123' || cleanId === '10281050') {
        const speedVal = parseInt(dataBytes[0], 16);
        setData(prev => ({ ...prev, speed: speedVal }));
      }
      return;
    }

    // 3. Handle hash-separated format: id#dlc#data or CAN#id#dlc#data
    let parts = trimmed.split('#');
    if (parts[0] === "CAN") parts.shift();
    
    if (parts.length >= 3) {
      const id = parts[0];
      const dlc = parts[1];
      const dataHex = parts[2];

      const lastTs = lastTimestampsRef.current[id] || 0;
      const now = Date.now();
      const cycleTime = lastTs ? Math.round(now - lastTs) : undefined;
      lastTimestampsRef.current[id] = now;

      const newFrame: CanFrame = {
        id: id.startsWith('0x') ? id.toUpperCase() : `0x${id.toUpperCase()}`,
        dlc: parseInt(dlc),
        data: dataHex.split(',').map(b => b.toUpperCase()).join(' '),
        timestamp: getPreciseTimestamp(),
        raw: trimmed,
        source: 'ESP32',
        cycleTime: cycleTime
      };

      setCanTrace(prev => [newFrame, ...prev].slice(0, 50));
      if (isSyncingCanRef.current) {
        canSyncBufferRef.current.push(newFrame);
        // Cap buffer at 5000 frames to prevent memory issues
        if (canSyncBufferRef.current.length > 5000) {
          canSyncBufferRef.current.shift();
        }
      }
      setLastEspUpdate(Date.now());

      // Basic decoding for speed (example)
      const cleanId = id.replace('0x', '').toLowerCase();
      if (cleanId === '123' || cleanId === '10281050') {
        const speedVal = parseInt(dataHex.split(',')[0], 16);
        setData(prev => ({ ...prev, speed: speedVal }));
      }
    } else if (trimmed.startsWith("SYS:")) {
      console.log("System Message:", trimmed);
    }
  };

  const disconnectSerial = async (isError = false) => {
    try {
      if (serialReader) {
        try {
          await serialReader.cancel();
        } catch (e) {
          // Ignore if already released or closed
        }
        setSerialReader(null);
      }
      if (serialPortRef.current) {
        try {
          await serialPortRef.current.close();
        } catch (e) {
          // Ignore if already closed
        }
        serialPortRef.current = null;
        setSerialPort(null);
      }
    } catch (error) {
      console.error("Error during serial disconnect:", error);
    } finally {
      setIsSerialConnected(false);
      if (isError) {
        setStatus({ 
          type: "error", 
          message: "Hardware Connection Lost. Please check your USB cable and click 'Connect' again." 
        });
      } else {
        setStatus({ type: "success", message: "Disconnected from Serial" });
      }
    }
  };

  const connectBluetooth = async (allDevices = false) => {
    if (!isBluetoothSupported) {
      setStatus({ type: "error", message: "Web Bluetooth is not supported in this browser." });
      return;
    }

    try {
      console.log("Requesting Bluetooth device...");
      const options: any = allDevices 
        ? { acceptAllDevices: true, optionalServices: ['6e400001-b5a3-f393-e0a9-e50e24dcca9e'] }
        : { 
            filters: [
              { name: 'OSM-BT-03' },
              { services: ['6e400001-b5a3-f393-e0a9-e50e24dcca9e'] }
            ],
            optionalServices: ['6e400001-b5a3-f393-e0a9-e50e24dcca9e'] 
          };

      const device = await (navigator as any).bluetooth.requestDevice(options);

      console.log("Connecting to GATT server...");
      const server = await device.gatt.connect();
      
      // Small delay to allow GATT to stabilize
      await new Promise(resolve => setTimeout(resolve, 500));

      console.log("Getting primary service...");
      const service = await server.getPrimaryService('6e400001-b5a3-f393-e0a9-e50e24dcca9e');
      
      console.log("Getting characteristics...");
      // Try plural getCharacteristics to be more robust
      const characteristics = await service.getCharacteristics();
      console.log("Found characteristics:", characteristics.map((c: any) => c.uuid));

      const txChar = characteristics.find((c: any) => c.uuid.toLowerCase() === '6e400003-b5a3-f393-e0a9-e50e24dcca9e');
      const rxChar = characteristics.find((c: any) => c.uuid.toLowerCase() === '6e400002-b5a3-f393-e0a9-e50e24dcca9e');

      if (!txChar || !rxChar) {
        throw new Error(`Missing characteristics. Found: ${characteristics.map((c: any) => c.uuid).join(', ')}`);
      }

      setBleDevice(device);
      setBleCharacteristic(rxChar);
      setIsBluetoothConnected(true);

      console.log("Starting notifications...");
      await txChar.startNotifications();
      txChar.addEventListener('characteristicvaluechanged', (event: any) => {
        const value = new TextDecoder().decode(event.target.value);
        processIncomingBleData(value);
      });

      device.addEventListener('gattserverdisconnected', () => {
        console.log("GATT server disconnected");
        setIsBluetoothConnected(false);
        setBleDevice(null);
        setBleCharacteristic(null);
      });

      setStatus({ type: "success", message: "Connected to OSM-BT-03 via Bluetooth" });
      setView("esp_dashboard");
    } catch (error: any) {
      console.error('Bluetooth Error:', error);
      let errorMsg = "Bluetooth connection failed";
      
      if (error.name === 'NotFoundError' || error.message.includes('User cancelled')) {
        errorMsg = "Connection cancelled or device not found.";
      } else if (error.name === 'SecurityError') {
        errorMsg = "Bluetooth access blocked by browser security. Try opening in a new tab.";
      } else if (error.message.includes('No Characteristics matching')) {
        errorMsg = "Hardware mismatch: The required CAN characteristics were not found on this device.";
      } else {
        errorMsg = error.message;
      }
      
      setStatus({ type: "error", message: errorMsg });
    }
  };

  const processIncomingBleData = (rawString: string) => {
    setLastRawMessage(rawString);
    const lines = rawString.split('\n');
    lines.forEach(line => {
      processIncomingSerialData(line);
    });
  };

  const sendBleCommand = async (cmd: string) => {
    if (!bleCharacteristic) return;
    try {
      const encoder = new TextEncoder();
      await bleCharacteristic.writeValue(encoder.encode(cmd + '\n'));
    } catch (error) {
      console.error('Send Error:', error);
    }
  };
  const [lastLogTime, setLastLogTime] = useState<string | null>(null);
  const [batchSize, setBatchSize] = useState(1); // Rows per request

  const getEstimatedTimeRemaining = () => {
    if (csvData.length === 0 || loggingStatus === "idle") return null;
    const remainingRows = csvData.length - currentCsvIndex;
    const totalRequests = Math.ceil(remainingRows / batchSize);
    const totalSeconds = (totalRequests * loggingInterval) / 1000;
    
    if (totalSeconds < 60) return `${Math.ceil(totalSeconds)}s`;
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = Math.ceil(totalSeconds % 60);
    return `${minutes}m ${seconds}s`;
  };

  // Continuous Logging Effect
  useEffect(() => {
    let intervalId: NodeJS.Timeout;

    if (loggingStatus === "running") {
      intervalId = setInterval(async () => {
        const entriesToLog: TelematicsData[] = [];

        if (csvData.length > 0) {
          // If CSV is loaded, log the next batch of rows
          if (currentCsvIndex >= csvData.length) {
            setLoggingStatus("idle");
            setCurrentCsvIndex(0);
            setStatus({ type: "success", message: "Finished logging all CSV rows!" });
            return;
          }
          
          const endIdx = Math.min(currentCsvIndex + batchSize, csvData.length);
          for (let i = currentCsvIndex; i < endIdx; i++) {
            entriesToLog.push(csvData[i]);
          }
          setCurrentCsvIndex(endIdx);
        } else {
          // If no CSV, log the current manual/live data
          entriesToLog.push({ ...data, timestamp: getPreciseTimestamp() });
        }

        // Send entries (either one by one or as a batch if the server/script supports it)
        // To be safe with standard Apps Scripts, we send them in parallel but individually
        try {
          await Promise.all(entriesToLog.map(entry => 
            fetch("/api/google-sheets", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(entry),
            })
          ));
          
          setLastLogTime(getPreciseTimestamp());
        } catch (error) {
          console.error("Network error during continuous logging:", error);
        }
      }, loggingInterval);
    }

    return () => {
      if (intervalId) clearInterval(intervalId);
    };
  }, [loggingStatus, currentCsvIndex, csvData, data, loggingInterval]);

  // WebSocket setup
  useEffect(() => {
    console.log("Initializing WebSocket connection...");
    const socket: Socket = io({
      reconnectionAttempts: 20,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 5000,
      transports: ["websocket", "polling"], // Prioritize websocket
      timeout: 20000,
      autoConnect: true
    });

    socket.on("connect", () => {
      setIsConnected(true);
      console.log("✅ Connected to telematics stream via Socket.io");
    });

    socket.on("connect_error", (error) => {
      console.error("❌ Socket connection error:", error);
      // Only show error status if it's not a temporary reconnection failure
      if (socket.active === false) {
        setStatus({ type: "error", message: `Socket connection failed: ${error.message}. Retrying...` });
      }
      setIsConnected(false);
    });

    socket.on("connect_timeout", () => {
      console.error("❌ Socket connection timeout");
      setIsConnected(false);
    });

    socket.on("reconnect_attempt", (attempt) => {
      console.log(`📡 Attempting to reconnect to Socket.io (Attempt ${attempt})...`);
    });

    socket.on("reconnect_failed", () => {
      console.error("❌ Socket.io reconnection failed after all attempts.");
      setStatus({ type: "error", message: "Socket.io connection lost. Please refresh the page." });
    });

    socket.on("disconnect", (reason) => {
      setIsConnected(false);
      console.log("❌ Disconnected from telematics stream:", reason);
    });

    socket.on("telematics_update", (newData: any) => {
      console.log("Received real-time update:", newData);
      
      // Defensive parsing to handle different ESP32 implementations
      const sanitizedData: TelematicsData = {
        vehicleId: newData.vehicleId || "Unknown",
        speed: Number(newData.speed) || 0,
        soc: Number(newData.soc) || 0,
        range: Number(newData.range) || 0,
        voltage: Number(newData.voltage) || 0,
        current: Number(newData.current) || 0,
        latitude: Number(newData.latitude) || 0,
        longitude: Number(newData.longitude) || 0,
        motorStatus: (String(newData.motorStatus).toLowerCase() === "on" || String(newData.motorStatus) === "1" || newData.motorStatus === 1) ? "on" : "off",
        chargingStatus: (String(newData.chargingStatus).toLowerCase() as any) || "idle",
        timestamp: getPreciseTimestamp(newData.timestamp)
      };

      setData(sanitizedData);
      setLastEspUpdate(Date.now());
      
      // Add a virtual CAN frame to the trace so the user sees activity in the dashboard
      const virtualFrame: CanFrame = {
        id: "0x7FF", // Generic telematics ID
        dlc: 8,
        data: `SPD:${Math.round(sanitizedData.speed)} SOC:${Math.round(sanitizedData.soc)}`,
        timestamp: getPreciseTimestamp(),
        raw: JSON.stringify(newData),
        source: 'VIRTUAL'
      };
      setCanTrace(prev => [virtualFrame, ...prev].slice(0, 50));

      // Optional: Auto-clear status when external data arrives
      setStatus({ type: "success", message: `Live update received from ${sanitizedData.vehicleId}` });
      setTimeout(() => setStatus(null), 3000);
    });

    return () => {
      socket.disconnect();
    };
  }, []);

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const { name, value } = e.target;
    const val = ["speed", "soc", "range", "voltage", "current", "latitude", "longitude"].includes(name)
      ? parseFloat(value) 
      : value;

    setData((prev) => {
      const newData = {
        ...prev,
        [name]: val,
        timestamp: getPreciseTimestamp(),
      };

      // Add a virtual CAN frame for manual entry so the trace window updates
      const virtualFrame: CanFrame = {
        id: "0xMAN", // Manual ID
        dlc: 8,
        data: `${name.toUpperCase().slice(0, 3)}: ${val}`,
        timestamp: getPreciseTimestamp(),
        raw: `MANUAL_ENTRY#${name}#${val}`,
        source: 'MANUAL'
      };
      setCanTrace(prevTrace => [virtualFrame, ...prevTrace].slice(0, 50));

      return newData;
    });
  };

  const useCurrentLocation = () => {
    if (!navigator.geolocation) {
      setStatus({ type: "error", message: "Geolocation is not supported by your browser." });
      return;
    }

    setIsGettingLocation(true);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setData((prev) => ({
          ...prev,
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          timestamp: getPreciseTimestamp(),
        }));
        setStatus({ type: "success", message: "Location updated from GPS!" });
        setIsGettingLocation(false);
        setTimeout(() => setStatus(null), 3000);
      },
      (error) => {
        console.error("Geolocation error:", error);
        setStatus({ type: "error", message: `Failed to get location: ${error.message}` });
        setIsGettingLocation(false);
      }
    );
  };

  const analyzeData = async () => {
    setIsAnalyzing(true);
    setAnalysis(null);
    try {
      const response = await genAI.models.generateContent({
        model: "gemini-3-flash-preview",
        contents: `Analyze this EV telematics data for potential issues or optimizations:
        Vehicle ID: ${data.vehicleId}
        Speed: ${data.speed} km/h
        SoC (State of Charge): ${data.soc}%
        Estimated Range: ${data.range} km
        Voltage: ${data.voltage} V
        Current: ${data.current} A
        Motor Status: ${data.motorStatus}
        Charging Status: ${data.chargingStatus}
        Location: ${data.latitude}, ${data.longitude}
        
        Provide a concise summary of the EV's health, battery efficiency, and any recommendations.`,
      });
      setAnalysis(response.text || "No analysis available.");
    } catch (error) {
      console.error("Analysis error:", error);
      setAnalysis("Failed to analyze data.");
    } finally {
      setIsAnalyzing(false);
    }
  };

  const sendToGoogleSheets = async () => {
    setIsSendingToSheet(true);
    setStatus(null);

    const entriesToProcess = csvData.length > 0 ? csvData : [data];
    let successCount = 0;
    let errorCount = 0;
    let lastResult: any = null;

    try {
      // Process in chunks of 5 to be much faster but avoid overwhelming the script
      const chunkSize = 5;
      for (let i = 0; i < entriesToProcess.length; i += chunkSize) {
        const chunk = entriesToProcess.slice(i, i + chunkSize);
        const results = await Promise.all(chunk.map(async (entry) => {
          try {
            const payload = {
              ...entry,
              spreadsheetId: googleSheetId,
              sheetName: vehicleNo || "CAN_Log", // Force vehicleNo
              vehicleId: vehicleNo || entry.vehicleId || "EV-2001", // Force vehicleNo
              fileName: vehicleNo // Add fileName for Drive
            };
            
            const response = await fetch("/api/google-sheets", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(payload),
            });
            
            const contentType = response.headers.get("content-type");
            let result;
            if (contentType && contentType.includes("application/json")) {
              result = await response.json();
            } else {
              const text = await response.text();
              result = { message: `Status ${response.status}`, details: text };
            }

            return { ok: response.ok, result };
          } catch (e) {
            return { ok: false, result: { message: "Fetch failed" } };
          }
        }));

        results.forEach(res => {
          if (res.ok) successCount++;
          else errorCount++;
          lastResult = res.result;
        });
      }

      if (errorCount === 0) {
        setStatus({ 
          type: "success", 
          message: csvData.length > 0 
            ? `Successfully logged all ${successCount} rows from CSV!` 
            : "Data sent to Google Sheets!",
          url: lastResult?.url
        });
        // Clear CSV data after successful upload
        if (csvData.length > 0) {
          setCsvData([]);
          setCsvFileName(null);
        }
      } else {
        setStatus({ 
          type: "error", 
          message: csvData.length > 0 
            ? `Batch complete with errors: ${successCount} successful, ${errorCount} failed.` 
            : "Failed to send to Google Sheets.",
          url: lastResult?.url,
          details: lastResult?.details
        });
      }
    } catch (error: any) {
      console.error("Google Sheets error:", error);
      setStatus({ 
        type: "error", 
        message: "Network error while sending to Google Sheets.",
        details: error.message || String(error)
      });
    } finally {
      setIsSendingToSheet(false);
    }
  };

  const handleCsvUpload = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    setCsvFileName(file.name);
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const text = e.target?.result as string;
        const lines = text.split(/\r?\n/);
        if (lines.length < 1) {
          throw new Error("File appears to be empty.");
        }

        // 1. Detect PCAN-View / Trace format
        const isTraceFile = lines.some(l => l.includes("Rx") || l.includes("Tx") || l.startsWith(";"));
        if (isTraceFile) {
          const traceFrames: CanFrame[] = [];
          const telematicsEntries: TelematicsData[] = [];

          lines.forEach(line => {
            const trimmed = line.trim();
            if (!trimmed || trimmed.startsWith(";")) return;

            const spaceParts = trimmed.split(/\s+/);
            if (spaceParts.length >= 7 && (spaceParts[4] === "Rx" || spaceParts[4] === "Tx")) {
              const id = spaceParts[3];
              const dlc = parseInt(spaceParts[5]);
              const dataBytes = spaceParts.slice(6, 6 + dlc);

              const frame: CanFrame = {
                id: id.startsWith('0x') ? id.toUpperCase() : `0x${id.toUpperCase()}`,
                dlc: dlc,
                data: dataBytes.map(b => b.toUpperCase()).join(' '),
                timestamp: spaceParts[1] || getPreciseTimestamp(),
                raw: trimmed
              };
              traceFrames.push(frame);

              // Try to decode some basic info if possible
              const cleanId = id.toLowerCase();
              if (cleanId === '18ff0360' || cleanId === '123') {
                telematicsEntries.push({
                  vehicleId: `TRACE-${id}`,
                  speed: parseInt(dataBytes[0], 16) || 0,
                  soc: parseInt(dataBytes[1], 16) || 0,
                  range: parseInt(dataBytes[2], 16) || 0,
                  voltage: parseInt(dataBytes[3], 16) || 0,
                  current: parseInt(dataBytes[4], 16) || 0,
                  latitude: 0,
                  longitude: 0,
                  motorStatus: "on",
                  chargingStatus: "idle",
                  timestamp: getPreciseTimestamp()
                });
              }
            }
          });

          if (traceFrames.length > 0) {
            setCanTrace(traceFrames.slice(0, 100));
            if (telematicsEntries.length > 0) {
              setCsvData(telematicsEntries);
              setStatus({
                type: "success",
                message: `Imported ${traceFrames.length} CAN frames and ${telematicsEntries.length} telematics rows from trace file.`
              });
            } else {
              setStatus({
                type: "success",
                message: `Imported ${traceFrames.length} CAN frames. No telematics data could be decoded automatically.`
              });
            }
            return;
          }
        }

        // 2. Standard CSV Parsing
        if (lines.length < 2) {
          throw new Error("CSV file appears to be empty or missing data rows.");
        }

        const headers = lines[0].split(",").map(h => h.trim().toLowerCase().replace(/[\s_]/g, ""));
        
        const parsedData: TelematicsData[] = lines.slice(1)
          .filter(line => line.trim() !== "")
          .map((line, lineIdx) => {
            const values = line.split(",").map(v => v.trim());
            const entry: any = {};
            
            headers.forEach((header, index) => {
              const val = values[index];
              if (!val) return;

              // Flexible header mapping
              if (header === "vehicleid" || header === "id" || header === "vid") {
                entry.vehicleId = val;
              } else if (header === "speed" || header === "velocity") {
                entry.speed = parseFloat(val) || 0;
              } else if (header === "soc" || header === "batterylevel" || header === "battery") {
                entry.soc = parseFloat(val) || 0;
              } else if (header === "range" || header === "distancetoempty") {
                entry.range = parseFloat(val) || 0;
              } else if (header === "voltage" || header === "volts") {
                entry.voltage = parseFloat(val) || 0;
              } else if (header === "current" || header === "amps") {
                entry.current = parseFloat(val) || 0;
              } else if (header === "latitude" || header === "lat") {
                entry.latitude = parseFloat(val) || 0;
              } else if (header === "longitude" || header === "lng" || header === "lon") {
                entry.longitude = parseFloat(val) || 0;
              } else if (header === "motorstatus" || header === "status" || header === "motor") {
                const status = val.toLowerCase();
                entry.motorStatus = (status === "on" || status === "1" || status === "true") ? "on" : "off";
              } else if (header === "chargingstatus" || header === "charging") {
                const status = val.toLowerCase();
                if (status.includes("charge") && !status.includes("dis")) entry.chargingStatus = "charging";
                else if (status.includes("dis")) entry.chargingStatus = "discharging";
                else entry.chargingStatus = "idle";
              } else if (header === "timestamp" || header === "time") {
                entry.timestamp = val;
              }
            });

            // Default values for missing fields
            entry.vehicleId = entry.vehicleId || `EV-AUTO-${lineIdx + 1}`;
            // Always re-format timestamp to ensure YYYY-MM-DD HH:mm:ss.SSS
            entry.timestamp = getPreciseTimestamp(entry.timestamp);
            entry.speed = entry.speed ?? 0;
            entry.soc = entry.soc ?? 0;
            entry.range = entry.range ?? 0;
            entry.voltage = entry.voltage ?? 0;
            entry.current = entry.current ?? 0;
            entry.latitude = entry.latitude ?? 0;
            entry.longitude = entry.longitude ?? 0;
            entry.motorStatus = entry.motorStatus || "off";
            entry.chargingStatus = entry.chargingStatus || "idle";

            return entry as TelematicsData;
          });

        if (parsedData.length === 0) {
          throw new Error("No valid data rows found in CSV.");
        }

        setCsvData(parsedData);
        setStatus({
          type: "success",
          message: `Successfully parsed ${parsedData.length} rows from ${file.name}. Click 'Log CSV' to upload.`
        });
      } catch (err: any) {
        console.error("CSV Parse Error:", err);
        setStatus({
          type: "error",
          message: `Failed to read CSV: ${err.message}`
        });
        setCsvData([]);
        setCsvFileName(null);
      }
    };
    reader.onerror = () => {
      setStatus({ type: "error", message: "Error reading file from disk." });
    };
    reader.readAsText(file);
  };

  const handlePcanPaste = (text: string) => {
    const lines = text.split('\n');
    lines.forEach(line => {
      if (line.trim()) {
        processIncomingSerialData(line.trim());
      }
    });
    setPcanPaste("");
    setStatus({ type: "success", message: "PCAN trace parsed successfully!" });
    setTimeout(() => setStatus(null), 2000);
  };

  const renderIntro = () => (
    <motion.div 
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -20 }}
      className="flex flex-col items-center justify-center min-h-[70vh] text-center space-y-8"
    >
      <div className="p-4 bg-blue-600 rounded-3xl shadow-2xl shadow-blue-500/20">
        <Car className="w-16 h-16 text-white" />
      </div>
      <div className="space-y-4 max-w-2xl">
        <h1 className="text-5xl font-bold tracking-tighter bg-gradient-to-b from-white to-white/50 bg-clip-text text-transparent">
          OSM Telematics Platform
        </h1>
        <p className="text-lg text-white/60 leading-relaxed">
          The next generation of EV fleet management. Seamlessly bridge your vehicle hardware to the cloud with real-time CAN bus monitoring, bulk data logging, and Gemini AI insights.
        </p>
      </div>
      <button 
        onClick={() => setView("options")}
        className="group relative px-8 py-4 bg-white text-black font-bold rounded-full overflow-hidden transition-all hover:scale-105 active:scale-95"
      >
        <span className="relative z-10 flex items-center gap-2">
          Enter Control Center <Play className="w-4 h-4 fill-current" />
        </span>
        <div className="absolute inset-0 bg-gradient-to-r from-blue-400 to-purple-400 opacity-0 group-hover:opacity-20 transition-opacity" />
      </button>
      <div className="grid grid-cols-3 gap-8 pt-12 border-t border-white/10 w-full max-w-xl">
        <div className="text-center">
          <p className="text-2xl font-bold text-blue-400">Real-time</p>
          <p className="text-[10px] text-white/40 uppercase tracking-widest">CAN Streaming</p>
        </div>
        <div className="text-center">
          <p className="text-2xl font-bold text-purple-400">AI-Ready</p>
          <p className="text-[10px] text-white/40 uppercase tracking-widest">Gemini Insights</p>
        </div>
        <div className="text-center">
          <p className="text-2xl font-bold text-green-400">Cloud</p>
          <p className="text-[10px] text-white/40 uppercase tracking-widest">Sheets Sync</p>
        </div>
      </div>
    </motion.div>
  );

  const renderOptions = () => (
    <motion.div 
      initial={{ opacity: 0, scale: 0.95 }}
      animate={{ opacity: 1, scale: 1 }}
      className="grid grid-cols-1 md:grid-cols-3 gap-8 py-12"
    >
      <button 
        onClick={() => setView("esp_dashboard")}
        className="group p-8 bg-white/5 border border-white/10 rounded-3xl text-left hover:bg-white/10 hover:border-purple-500/50 transition-all space-y-6"
      >
        <div className="p-4 bg-purple-500/20 rounded-2xl w-fit group-hover:scale-110 transition-transform">
          <Activity className="w-8 h-8 text-purple-400" />
        </div>
        <div>
          <h3 className="text-2xl font-bold mb-2">Live CAN Trace</h3>
          <p className="text-white/50 text-sm leading-relaxed">
            Real-time CAN bus monitoring and decoding. View live traffic from your vehicle or hardware.
          </p>
        </div>
        <div className="flex items-center gap-2 text-purple-400 text-sm font-bold">
          Open Trace <Activity className="w-4 h-4" />
        </div>
      </button>

      <button 
        onClick={() => setView("esp_setup")}
        className="group p-8 bg-white/5 border border-white/10 rounded-3xl text-left hover:bg-white/10 hover:border-green-500/50 transition-all space-y-6"
      >
        <div className="p-4 bg-green-500/20 rounded-2xl w-fit group-hover:scale-110 transition-transform">
          <Wifi className="w-8 h-8 text-green-400" />
        </div>
        <div>
          <h3 className="text-2xl font-bold mb-2">ESP32 Hardware Link</h3>
          <p className="text-white/50 text-sm leading-relaxed">
            Direct hardware integration via CAN bus. Stream live vehicle data directly from your ESP32 to the dashboard.
          </p>
        </div>
        <div className="flex items-center gap-2 text-green-400 text-sm font-bold">
          Connect Hardware <Wifi className="w-4 h-4" />
        </div>
      </button>

      <button 
        onClick={() => setView("bridge")}
        className="group p-8 bg-white/5 border border-white/10 rounded-3xl text-left hover:bg-white/10 hover:border-blue-500/50 transition-all space-y-6"
      >
        <div className="p-4 bg-blue-500/20 rounded-2xl w-fit group-hover:scale-110 transition-transform">
          <Send className="w-8 h-8 text-blue-400" />
        </div>
        <div>
          <h3 className="text-2xl font-bold mb-2">Telematics Bridge</h3>
          <p className="text-white/50 text-sm leading-relaxed">
            Manual data entry and bulk CSV logging. Perfect for historical data migration or manual testing of cloud integrations.
          </p>
        </div>
        <div className="flex items-center gap-2 text-blue-400 text-sm font-bold">
          Open Bridge <Send className="w-4 h-4" />
        </div>
      </button>
    </motion.div>
  );

  const renderEspSetup = () => (
    <motion.div 
      initial={{ opacity: 0, x: 20 }}
      animate={{ opacity: 1, x: 0 }}
      className="max-w-4xl mx-auto py-12 space-y-8"
    >
      <div className="flex items-center justify-between">
        <div className="space-y-2">
          <h2 className="text-3xl font-bold">Hardware Connection</h2>
          <p className="text-white/50">Link your ESP32 to PCAN hardware for live CAN bus monitoring.</p>
        </div>
        <button 
          onClick={() => setView("options")}
          className="text-xs font-bold uppercase tracking-widest text-white/40 hover:text-white transition-colors flex items-center gap-2"
        >
          <Square className="w-3 h-3" /> Back to Modules
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="space-y-6">
          <div className="p-6 bg-blue-500/5 border border-blue-500/20 rounded-2xl space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3 text-blue-400">
                <Bluetooth className="w-6 h-6" />
                <h3 className="font-bold">Bluetooth Link (OSM-BT-03)</h3>
              </div>
              <div className={`px-2 py-1 rounded text-[10px] font-bold uppercase ${isBluetoothConnected ? 'bg-green-500/20 text-green-400' : 'bg-white/5 text-white/20'}`}>
                {isBluetoothConnected ? 'Connected' : 'Disconnected'}
              </div>
            </div>
            
            <p className="text-sm text-white/60">Your hardware uses BLE for high-speed CAN monitoring. Connect directly to your ESP32 from the browser.</p>
            
            <div className="flex flex-col gap-4">
              <div className="p-4 bg-blue-500/5 border border-blue-500/20 rounded-xl space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-blue-400">
                    <Bluetooth className="w-5 h-5" />
                    <h3 className="font-bold text-sm">Bluetooth Link</h3>
                  </div>
                  <div className={`px-2 py-0.5 rounded text-[8px] font-bold uppercase ${isBluetoothConnected ? 'bg-green-500/20 text-green-400' : 'bg-white/5 text-white/20'}`}>
                    {isBluetoothConnected ? 'Connected' : 'Disconnected'}
                  </div>
                </div>
                <button 
                  onClick={isBluetoothConnected ? () => bleDevice?.gatt.disconnect() : () => connectBluetooth(false)}
                  disabled={!isBluetoothSupported || isSerialConnected}
                  className={`w-full py-3 rounded-lg font-bold text-sm transition-all flex items-center justify-center gap-2 ${
                    isBluetoothConnected 
                    ? 'bg-red-500/10 border border-red-500/20 text-red-400 hover:bg-red-500/20' 
                    : 'bg-blue-500 border border-blue-400 text-white hover:bg-blue-600'
                  }`}
                >
                  {isBluetoothConnected ? 'Disconnect BLE' : 'Connect via Bluetooth'}
                  <Bluetooth className="w-4 h-4" />
                </button>
              </div>

              <div className="p-4 bg-purple-500/5 border border-purple-500/20 rounded-xl space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-purple-400">
                    <Activity className="w-5 h-5" />
                    <h3 className="font-bold text-sm">USB Serial Link</h3>
                  </div>
                  <div className={`px-2 py-0.5 rounded text-[8px] font-bold uppercase ${isSerialConnected ? 'bg-green-500/20 text-green-400' : 'bg-white/5 text-white/20'}`}>
                    {isSerialConnected ? 'Connected' : 'Disconnected'}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-[10px] text-white/40 uppercase font-bold">Baud Rate</label>
                    <select 
                      value={baudRate}
                      onChange={(e) => setBaudRate(parseInt(e.target.value))}
                      disabled={isSerialConnected}
                      className="w-full bg-black/40 border border-white/10 rounded px-2 py-1.5 text-xs focus:outline-none focus:border-purple-500 transition-colors disabled:opacity-50"
                    >
                      <option value={9600}>9600</option>
                      <option value={38400}>38400</option>
                      <option value={115200}>115200</option>
                      <option value={230400}>230400</option>
                      <option value={250000}>250000</option>
                      <option value={500000}>500000</option>
                      <option value={921600}>921600</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-[10px] text-white/40 uppercase font-bold">Mode</label>
                    <button 
                      onClick={() => setIsPcanMode(!isPcanMode)}
                      className={`w-full py-1.5 rounded text-[10px] font-bold uppercase transition-all ${isPcanMode ? 'bg-purple-500 text-white' : 'bg-white/5 border border-white/10 text-white/40'}`}
                    >
                      {isPcanMode ? 'PCAN Mode ON' : 'Standard Mode'}
                    </button>
                  </div>
                </div>

                {isPcanMode && (
                  <div className="p-2 bg-blue-500/10 border border-blue-500/20 rounded text-[9px] text-blue-300 leading-tight">
                    <p className="font-bold mb-1">PCAN-View Instructions:</p>
                    <p>1. Open PCAN-View &gt; Trace Tab</p>
                    <p>2. Right-click &gt; Log to File (or Copy to Clipboard)</p>
                    <p>3. Ensure your Serial Bridge is sending the Trace format.</p>
                  </div>
                )}

                <button 
                  onClick={isSerialConnected ? () => disconnectSerial(false) : connectSerial}
                  disabled={!isSerialSupported || isBluetoothConnected}
                  className={`w-full py-3 rounded-lg font-bold text-sm transition-all flex items-center justify-center gap-2 ${
                    isSerialConnected 
                    ? 'bg-red-500/10 border border-red-500/20 text-red-400 hover:bg-red-500/20' 
                    : 'bg-purple-500 border border-purple-400 text-white hover:bg-purple-600 shadow-lg shadow-purple-500/20'
                  }`}
                >
                  {isSerialConnected ? 'Disconnect Serial' : 'Connect via USB Serial'}
                  <Activity className="w-4 h-4" />
                </button>
              </div>

              {!isBluetoothConnected && !isSerialConnected && isBluetoothSupported && (
                <button 
                  onClick={() => connectBluetooth(true)}
                  className="w-full py-2 rounded-lg text-[10px] font-bold uppercase tracking-widest text-white/40 hover:text-white hover:bg-white/5 transition-all"
                >
                  Scan for all BLE devices
                </button>
              )}
            </div>

            {!isBluetoothSupported && (
              <p className="text-[10px] text-red-400 text-center italic">Web Bluetooth is not supported in this browser.</p>
            )}

            <div className="pt-4 border-t border-white/5 space-y-3">
              <p className="text-[10px] font-bold uppercase tracking-widest text-white/30">PCAN Hardware Integration</p>
              <div className="space-y-4">
                <div className="p-4 bg-blue-500/5 border border-blue-500/20 rounded-xl space-y-3">
                  <div className="flex items-center gap-2 text-blue-400">
                    <Terminal className="w-5 h-5" />
                    <h3 className="font-bold text-sm">PCAN Live Paste</h3>
                  </div>
                  <p className="text-[10px] text-white/40">Paste a line from PCAN-View Trace to update the dashboard instantly.</p>
                  <div className="flex gap-2">
                    <input 
                      type="text"
                      value={pcanPaste}
                      onChange={(e) => setPcanPaste(e.target.value)}
                      placeholder="e.g. 110 36.254 DT 18FF0360 Rx 8 00 00..."
                      className="flex-1 bg-black/40 border border-white/10 rounded px-3 py-2 text-[10px] font-mono focus:outline-none focus:border-blue-500 transition-colors"
                      onKeyDown={(e) => e.key === 'Enter' && handlePcanPaste(pcanPaste)}
                    />
                    <button 
                      onClick={() => handlePcanPaste(pcanPaste)}
                      className="px-4 py-2 bg-blue-500 hover:bg-blue-600 text-white text-[10px] font-bold uppercase rounded transition-all"
                    >
                      Parse
                    </button>
                  </div>
                </div>

                <div className="p-4 bg-green-500/5 border border-green-500/20 rounded-xl space-y-3">
                  <div className="flex items-center gap-2 text-green-400">
                    <Code2 className="w-5 h-5" />
                    <h3 className="font-bold text-sm">PCAN Python Bridge</h3>
                  </div>
                  <p className="text-[10px] text-white/40 leading-tight">Run this script locally to bridge your PCAN hardware to this application via WebSockets.</p>
                  <div className="relative group">
                    <pre className="bg-black/60 p-3 rounded-lg text-[8px] text-green-400/80 overflow-x-auto font-mono custom-scrollbar max-h-40">
{`import can
import requests
import time

# Configure PCAN
bus = can.interface.Bus(bustype='pcan', channel='PCAN_USBBUS1', bitrate=500000)

print("PCAN Bridge Active...")
while True:
    msg = bus.recv()
    if msg:
        # Example: ID 0x18FF0360 (Speed/SOC)
        if msg.arbitration_id == 0x18FF0360:
            data = {
                "vehicleId": "PCAN-LIVE",
                "speed": msg.data[0],
                "soc": msg.data[1],
                "voltage": 400,
                "current": -10
            }
            try:
                requests.post("${window.location.origin}/api/telematics", json=data)
            except:
                pass`}
                    </pre>
                    <button 
                      onClick={() => {
                        const script = `import can\nimport requests\nimport time\n\nbus = can.interface.Bus(bustype='pcan', channel='PCAN_USBBUS1', bitrate=500000)\n\nprint("PCAN Bridge Active...")\nwhile True:\n    msg = bus.recv()\n    if msg:\n        if msg.arbitration_id == 0x18FF0360:\n            data = {\n                "vehicleId": "PCAN-LIVE",\n                "speed": msg.data[0],\n                "soc": msg.data[1],\n                "voltage": 400,\n                "current": -10\n            }\n            try:\n                requests.post("${window.location.origin}/api/telematics", json=data)\n            except:\n                pass`;
                        navigator.clipboard.writeText(script);
                        setStatus({ type: "success", message: "Bridge script copied to clipboard!" });
                        setTimeout(() => setStatus(null), 2000);
                      }}
                      className="absolute top-2 right-2 p-1.5 bg-white/5 hover:bg-white/10 rounded opacity-0 group-hover:opacity-100 transition-opacity"
                    >
                      <Copy className="w-3 h-3 text-white/40" />
                    </button>
                  </div>
                </div>
              </div>
            </div>

            <div className="pt-4 border-t border-white/5 space-y-3">
              <p className="text-[10px] font-bold uppercase tracking-widest text-white/30">Troubleshooting</p>
              <div className="space-y-2">
                <div className="flex items-start gap-2 text-[10px] text-white/50">
                  <div className="w-1 h-1 rounded-full bg-blue-400 mt-1" />
                  <p>Ensure your ESP32 Serial Monitor shows <span className="text-blue-400 font-mono">SYS:BLE_INIT_SUCCESS</span></p>
                </div>
                <div className="flex items-start gap-2 text-[10px] text-white/50">
                  <div className="w-1 h-1 rounded-full bg-blue-400 mt-1" />
                  <p>Open this app in a **New Tab** to bypass iframe security restrictions.</p>
                </div>
                <button 
                  onClick={() => window.open(window.location.href, '_blank')}
                  className="w-full py-2 bg-white/5 hover:bg-white/10 border border-white/10 rounded-lg text-[10px] font-bold uppercase tracking-widest transition-all flex items-center justify-center gap-2"
                >
                  Open in New Tab <Upload className="w-3 h-3 rotate-45" />
                </button>
              </div>
            </div>
          </div>

          <div className="p-6 bg-white/5 border border-white/10 rounded-2xl space-y-4">
            <div className="flex items-center gap-3 text-blue-400">
              <div className="w-8 h-8 rounded-full bg-blue-400/20 flex items-center justify-center font-bold">1</div>
              <h3 className="font-bold">Target Endpoint (WiFi Mode)</h3>
            </div>
            <p className="text-sm text-white/60">Configure your ESP32 to send HTTP POST requests to this URL:</p>
            <div className="relative group">
              <code className="block bg-black p-4 rounded-xl text-blue-300 break-all font-mono text-sm border border-white/5">
                {window.location.origin}/api/telematics
              </code>
              <button 
                onClick={() => {
                  navigator.clipboard.writeText(`${window.location.origin}/api/telematics`);
                  setStatus({ type: "success", message: "URL copied to clipboard!" });
                  setTimeout(() => setStatus(null), 2000);
                }}
                className="absolute right-2 top-2 p-2 bg-white/10 hover:bg-white/20 rounded-lg transition-colors"
              >
                <Upload className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="p-6 bg-white/5 border border-white/10 rounded-2xl space-y-4">
            <div className="flex items-center gap-3 text-purple-400">
              <div className="w-8 h-8 rounded-full bg-purple-400/20 flex items-center justify-center font-bold">2</div>
              <h3 className="font-bold">Payload Structure</h3>
            </div>
            <p className="text-sm text-white/60">Ensure your JSON payload matches this format:</p>
            <pre className="bg-black p-4 rounded-xl text-xs text-white/40 font-mono border border-white/5 overflow-auto">
              {`{
  "vehicleId": "EV-01",
  "speed": 45,
  "soc": 82,
  "range": 310,
  "voltage": 398,
  "current": -12,
  "motorStatus": "on",
  "chargingStatus": "discharging"
}`}
            </pre>
          </div>
        </div>

        <div className="space-y-6">
          <div className="p-6 bg-blue-500/5 border border-blue-500/20 rounded-2xl space-y-4">
            <div className="flex items-center gap-3 text-blue-400">
              <div className="w-8 h-8 rounded-full bg-blue-400/20 flex items-center justify-center font-bold">3</div>
              <h3 className="font-bold">PCAN Wiring Diagram</h3>
            </div>
            <div className="bg-black/40 p-6 rounded-xl border border-white/5 space-y-6">
              <div className="flex items-center justify-between text-[10px] text-white/40 font-mono">
                <div className="flex flex-col items-center gap-2">
                  <div className="w-12 h-12 bg-blue-500/20 rounded-lg border border-blue-500/50 flex items-center justify-center text-blue-400">ESP32</div>
                  <span>GPIO 4/5</span>
                </div>
                <div className="h-px bg-white/10 flex-1 mx-4 relative">
                  <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 bg-black px-2">CAN TX/RX</div>
                </div>
                <div className="flex flex-col items-center gap-2">
                  <div className="w-12 h-12 bg-purple-500/20 rounded-lg border border-purple-500/50 flex items-center justify-center text-purple-400">SN65HVD</div>
                  <span>Transceiver</span>
                </div>
                <div className="h-px bg-white/10 flex-1 mx-4 relative">
                  <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 bg-black px-2">CAN H/L</div>
                </div>
                <div className="flex flex-col items-center gap-2">
                  <div className="w-12 h-12 bg-green-500/20 rounded-lg border border-green-500/50 flex items-center justify-center text-green-400">PCAN</div>
                  <span>DB9 Pin 7/2</span>
                </div>
              </div>
              
              <div className="space-y-2 text-[10px] text-white/60">
                <div className="flex justify-between border-b border-white/5 pb-1">
                  <span>CAN High</span>
                  <span className="text-blue-400">PCAN Pin 7</span>
                </div>
                <div className="flex justify-between border-b border-white/5 pb-1">
                  <span>CAN Low</span>
                  <span className="text-blue-400">PCAN Pin 2</span>
                </div>
                <div className="flex justify-between border-b border-white/5 pb-1">
                  <span>GND</span>
                  <span className="text-blue-400">PCAN Pin 3/6</span>
                </div>
                <div className="flex justify-between">
                  <span>Termination</span>
                  <span className="text-yellow-400">120Ω Resistor Required</span>
                </div>
              </div>
            </div>
          </div>

          <div className="p-6 bg-white/5 border border-white/10 rounded-2xl space-y-4">
            <div className="flex items-center gap-3 text-blue-400">
              <div className="w-8 h-8 rounded-full bg-blue-400/20 flex items-center justify-center font-bold">4</div>
              <h3 className="font-bold">Vehicle Identification</h3>
            </div>
            <div className="space-y-4">
              <div>
                <label className="block text-[10px] text-white/40 uppercase font-bold mb-2">Vehicle Number (File Name Prefix)</label>
                <input 
                  type="text"
                  value={vehicleNo}
                  onChange={(e) => {
                    const val = e.target.value;
                    setVehicleNo(val);
                    if (val) {
                      setGoogleDriveFileName(val);
                      setGoogleSheetName(val);
                      setData(prev => ({ ...prev, vehicleId: val }));
                    }
                  }}
                  placeholder="e.g. MH-12-AB-1234"
                  className="w-full bg-black/40 border border-white/10 rounded-xl px-4 py-3 text-sm focus:border-blue-500/50 outline-none transition-all"
                />
                <p className="text-[10px] text-white/40 mt-2 italic">This will be used as the file name prefix in your Google Drive folder.</p>
              </div>
            </div>
          </div>

          <div className="p-6 bg-white/5 border border-white/10 rounded-2xl flex items-center justify-between">
            <div className="flex items-center gap-4">
              <div className={`p-3 rounded-xl ${lastEspUpdate && (Date.now() - lastEspUpdate < 10000) ? 'bg-green-500/20' : 'bg-white/5'}`}>
                <Wifi className={`w-6 h-6 ${lastEspUpdate && (Date.now() - lastEspUpdate < 10000) ? 'text-green-400 animate-pulse' : 'text-white/20'}`} />
              </div>
              <div>
                <p className="font-bold">Live Status</p>
                <p className="text-xs text-white/40">
                  {lastEspUpdate && (Date.now() - lastEspUpdate < 10000) 
                    ? `Data Stream Active` 
                    : 'Waiting for hardware...'}
                </p>
              </div>
            </div>
            <button 
              onClick={() => setView("esp_dashboard")}
              className="px-6 py-2 bg-blue-600 hover:bg-blue-700 rounded-lg font-bold transition-all flex items-center gap-2 shadow-lg shadow-blue-500/20"
            >
              Trace Dashboard <Activity className="w-4 h-4" />
            </button>
          </div>

          <div className="p-6 bg-white/5 border border-white/10 rounded-2xl space-y-4">
            <div className="p-4 bg-blue-500/10 border border-blue-500/20 rounded-xl space-y-2">
              <div className="flex items-center justify-between text-[10px] uppercase font-bold tracking-wider">
                <span className="text-white/40">Sync Configuration</span>
                <span className="text-blue-400">Active</span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="p-2 bg-black/20 rounded border border-white/5">
                  <p className="text-[8px] text-white/30 uppercase">Drive Folder ID</p>
                  <p className="text-[10px] text-white/80 truncate font-mono">{googleDriveFolderId}</p>
                </div>
                <div className="p-2 bg-black/20 rounded border border-white/5">
                  <p className="text-[8px] text-white/30 uppercase">Vehicle ID</p>
                  <p className="text-[10px] text-white/80 truncate font-mono">{vehicleNo || 'Default'}</p>
                </div>
              </div>
              <div className="flex items-center gap-2 text-[10px]">
                <div className={`w-2 h-2 rounded-full ${lastSyncTime ? 'bg-green-500 animate-pulse' : 'bg-white/20'}`} />
                <span className="text-white/60">
                  {lastSyncTime ? `Last successful sync: ${new Date(lastSyncTime).toLocaleTimeString()}` : 'No data synced yet'}
                </span>
              </div>
            </div>

            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3 text-yellow-400">
                <div className="w-8 h-8 rounded-full bg-yellow-400/20 flex items-center justify-center font-bold">5</div>
                <h3 className="font-bold">Test Connection</h3>
              </div>
              <div className={`px-2 py-1 rounded text-[10px] font-bold uppercase ${isConnected ? 'bg-green-500/20 text-green-400' : 'bg-red-500/20 text-red-400'}`}>
                Socket: {isConnected ? 'Connected' : 'Disconnected'}
              </div>
            </div>
            <p className="text-sm text-white/60">Verify your Google Sheets connection by sending a test packet.</p>
            <div className="flex gap-3">
              <button 
                onClick={async () => {
                  try {
                    const testData = {
                      ...data,
                      folderId: googleDriveFolderId,
                      fileName: vehicleNo, // Force vehicleNo
                      vehicleId: vehicleNo, // Force vehicleNo
                      speed: Math.floor(Math.random() * 100),
                      soc: Math.floor(Math.random() * 100),
                      timestamp: getPreciseTimestamp()
                    };
                    setStatus({ type: "loading", message: "Sending test packet to Google Drive..." });
                    const res = await fetch("/api/google-sheets", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify(testData)
                    });
                    const result = await res.json();
                    if (res.ok) {
                      setStatus({ 
                        type: "success", 
                        message: `Test successful! Data saved to Google Drive.`,
                        details: result.details
                      });
                      setLastSyncTime(Date.now());
                    } else {
                      throw new Error(result.message || "Failed to send test packet.");
                    }
                  } catch (error: any) {
                    console.error("❌ Test Sync Failed:", error);
                    setStatus({ 
                      type: "error", 
                      message: `Sync Failed: ${error.message}`,
                      details: error.details || "Check server logs for more info."
                    });
                  }
                }}
                className="flex-1 py-3 bg-yellow-600 hover:bg-yellow-700 text-white font-bold rounded-xl transition-all flex items-center justify-center gap-2"
              >
                <Database className="w-4 h-4" />
                Test Sync
              </button>
              <button 
                onClick={async () => {
                  try {
                    const testData = {
                      spreadsheetId: googleSheetId,
                      sheetName: googleSheetName || vehicleNo || "RAW_CAN_TEST",
                      vehicleId: vehicleNo || "TEST-VEHICLE",
                      isRawData: true,
                      data: [{
                        timestamp: getPreciseTimestamp(),
                        canId: "0x18FF0360",
                        dlc: 8,
                        b0: "AA", b1: "BB", b2: "CC", b3: "DD",
                        b4: "EE", b5: "FF", b6: "00", b7: "11",
                        cycleTime: "100"
                      }]
                    };
                    setStatus({ type: "loading", message: "Sending test RAW CAN packet..." });
                    const res = await fetch("/api/google-sheets", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify(testData)
                    });
                    const result = await res.json();
                    if (res.ok) {
                      setStatus({ 
                        type: "success", 
                        message: `RAW CAN Test successful!`,
                        details: result.details
                      });
                    } else {
                      throw new Error(result.message || "Failed to send RAW CAN test packet.");
                    }
                  } catch (error: any) {
                    setStatus({ type: "error", message: `RAW CAN Test Failed: ${error.message}` });
                  }
                }}
                className="flex-1 py-3 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-xl transition-all flex items-center justify-center gap-2"
              >
                <Database className="w-4 h-4" />
                Test Raw Sync
              </button>
              <button 
                onClick={async () => {
                  try {
                    const testData = {
                      ...data,
                      vehicleId: "SIM-001",
                      speed: Math.floor(Math.random() * 100),
                      soc: Math.floor(Math.random() * 100),
                      timestamp: getPreciseTimestamp()
                    };
                    const res = await fetch("/api/telematics", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify(testData)
                    });
                    if (res.ok) {
                      setStatus({ type: "success", message: "Simulation packet sent! Check dashboard." });
                    } else {
                      const err = await res.json();
                      setStatus({ type: "error", message: `Simulation failed: ${err.message}` });
                    }
                  } catch (e: any) {
                    setStatus({ type: "error", message: `Network error: ${e.message}` });
                  }
                }}
                className="px-6 py-3 bg-white/5 hover:bg-white/10 text-white/60 font-bold rounded-xl transition-all border border-white/10"
              >
                Simulate
              </button>
            </div>
          </div>
        </div>
      </div>
    </motion.div>
  );

  const renderEspDashboard = () => (
    <motion.div 
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      className="space-y-6"
    >
      <div className="flex items-center justify-between bg-white/5 border border-white/10 p-4 rounded-2xl">
        <div className="flex items-center gap-4">
          <div className={`p-2 rounded-lg ${isBluetoothConnected ? 'bg-blue-500/20' : isSerialConnected ? 'bg-purple-500/20' : 'bg-green-500/20'}`}>
            {isBluetoothConnected ? <Bluetooth className="w-5 h-5 text-blue-400 animate-pulse" /> : isSerialConnected ? <Activity className="w-5 h-5 text-purple-400 animate-pulse" /> : <Wifi className="w-5 h-5 text-green-400 animate-pulse" />}
          </div>
          <div>
            <h2 className="font-bold">Live CAN Trace</h2>
            <p className="text-[10px] text-white/40 uppercase tracking-widest">
              {isBluetoothConnected ? 'Hardware: OSM-BT-03 (BLE)' : isSerialConnected ? 'Hardware: ESP32 (USB Serial)' : `Hardware: ${data.vehicleId} (WiFi)`}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {lastSyncTime && (
            <div className="px-3 py-1 bg-green-500/10 border border-green-500/20 rounded-lg flex items-center gap-2">
              <span className="text-[10px] text-white/40 uppercase font-bold">Last Sync:</span>
              <span className="text-[10px] text-green-400 font-bold">{new Date(lastSyncTime).toLocaleTimeString()}</span>
            </div>
          )}
          <div className="flex items-center gap-2 bg-white/5 border border-white/10 px-3 py-1 rounded-lg">
            <span className="text-[10px] text-white/40 uppercase font-bold">Vehicle No:</span>
            <input 
              type="text"
              value={vehicleNo}
              onChange={(e) => {
                setVehicleNo(e.target.value);
                if (e.target.value) setGoogleSheetName(e.target.value);
              }}
              placeholder="Enter No."
              className="bg-transparent border-none outline-none text-[10px] text-blue-400 w-20 font-bold uppercase"
            />
          </div>
          <button 
            onClick={() => setView("esp_setup")}
            className="px-3 py-1 bg-white/5 border border-white/10 rounded-lg text-[10px] font-bold uppercase hover:bg-white/10 transition-colors flex items-center gap-2"
          >
            <Square className="w-3 h-3" /> Back to Setup
          </button>
          {(isBluetoothConnected || isSerialConnected || isConnected) && (
            <div className="flex items-center gap-2">
              <button 
                onClick={isBluetoothConnected ? () => sendBleCommand('ID?') : isSerialConnected ? () => sendSerialCommand("ID?") : () => {}}
                className="px-3 py-1 bg-blue-500/20 border border-blue-500/30 rounded-lg text-[10px] font-bold uppercase hover:bg-blue-500/30 transition-colors"
                style={{ display: (isBluetoothConnected || isSerialConnected) ? 'block' : 'none' }}
              >
                Identify Hardware (ID?)
              </button>
              <button 
                onClick={() => {
                  if (!vehicleNo) {
                    setStatus({ type: "error", message: "Please enter a Vehicle No. before syncing." });
                    return;
                  }
                  setIsSyncingCan(!isSyncingCan);
                }}
                className={`px-3 py-1 border rounded-lg text-[10px] font-bold uppercase flex items-center gap-2 transition-all ${
                  isSyncingCan 
                    ? 'bg-green-500/20 border-green-500/50 text-green-400 hover:bg-green-500/30' 
                    : 'bg-white/5 border-white/10 text-white/60 hover:bg-white/10'
                }`}
              >
                {isSyncingCan ? <Cloud className="w-3 h-3" /> : <CloudOff className="w-3 h-3" />}
                {isSyncingCan ? 'Syncing to Cloud' : 'Sync to Cloud'}
                {bufferCount > 0 && (
                  <span className="ml-1 px-1.5 py-0.5 bg-blue-500 text-white rounded-full text-[8px] animate-pulse">
                    {bufferCount}
                  </span>
                )}
              </button>
            </div>
          )}
          <div className="px-3 py-1 bg-black/40 rounded-full border border-white/5 text-[10px]">
            <span className="text-white/40 mr-2">LAT:</span>
            <span className="text-blue-400">{data.latitude.toFixed(4)}</span>
          </div>
          <div className="px-3 py-1 bg-black/40 rounded-full border border-white/5 text-[10px]">
            <span className="text-white/40 mr-2">LNG:</span>
            <span className="text-blue-400">{data.longitude.toFixed(4)}</span>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        {[
          { label: "Speed", value: `${data.speed} km/h`, icon: Activity, color: "text-blue-400" },
          { label: "Battery", value: `${data.soc}%`, icon: Battery, color: data.soc < 20 ? "text-red-400" : "text-green-400" },
          { label: "Voltage", value: `${data.voltage}V`, icon: Power, color: "text-purple-400" },
          { label: "Current", value: `${data.current}A`, icon: Activity, color: "text-yellow-400" },
        ].map((stat, i) => (
          <div key={i} className="bg-white/5 border border-white/10 p-6 rounded-2xl space-y-2">
            <div className="flex items-center justify-between">
              <stat.icon className={`w-5 h-5 ${stat.color}`} />
              <p className="text-[10px] text-white/40 uppercase font-bold">{stat.label}</p>
            </div>
            <p className="text-2xl font-bold tracking-tighter">{stat.value}</p>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-white/5 border border-white/10 rounded-2xl p-6 h-[450px] flex flex-col">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-3">
              <h3 className="text-sm font-bold uppercase tracking-widest text-white/40">Real-time CAN Stream</h3>
              {isSyncingCan && (
                <span className="flex items-center gap-1 text-[8px] px-2 py-0.5 bg-green-500/20 text-green-400 rounded-full animate-pulse font-bold uppercase tracking-widest">
                  <Cloud className="w-2 h-2" /> Sync Active
                </span>
              )}
            </div>
            <button 
              onClick={() => setCanTrace([])}
              className="text-[10px] text-red-400/60 hover:text-red-400 uppercase tracking-widest transition-colors"
            >
              Clear Trace
            </button>
          </div>
            <div className="flex-1 bg-black/40 rounded-xl p-4 font-mono text-[10px] overflow-auto space-y-1">
              <div className="text-blue-400/60 border-b border-white/5 pb-1 mb-2 flex justify-between sticky top-0 bg-black/40 backdrop-blur-sm">
                <span className="w-32">TIMESTAMP</span>
                <span className="w-16">ID</span>
                <span className="flex-1">DATA PAYLOAD</span>
                <span className="w-16 text-right">CYCLE</span>
                <span className="w-12 text-right">SRC</span>
              </div>
              {canTrace.length === 0 ? (
                <div className="h-full flex items-center justify-center text-white/10 italic">
                  Waiting for CAN frames...
                </div>
              ) : (
                canTrace.map((frame, i) => (
                  <div key={i} className={`flex justify-between items-center ${i === 0 ? 'text-white' : 'text-white/40'} border-b border-white/5 py-1`}>
                    <span className="w-32">{frame.timestamp}</span>
                    <span className="w-16 text-blue-400 font-bold">{frame.id}</span>
                    <span className="flex-1 truncate font-mono">{frame.data}</span>
                    <span className="w-16 text-right text-blue-300/60">
                      {frame.cycleTime ? `${frame.cycleTime}ms` : '-'}
                    </span>
                    <span className={`w-12 text-right text-[8px] font-bold px-1 rounded ${
                      frame.source === 'PCAN' ? 'bg-purple-500/20 text-purple-400' : 
                      frame.source === 'SLCAN' ? 'bg-blue-500/20 text-blue-400' : 
                      'bg-green-500/20 text-green-400'
                    }`}>
                      {frame.source || 'ESP'}
                    </span>
                  </div>
                ))
              )}
            </div>
        </div>
        
        <div className="bg-white/5 border border-white/10 rounded-2xl p-6 space-y-6">
          <h3 className="text-sm font-bold uppercase tracking-widest text-white/40">Hardware Debug</h3>
          <div className="space-y-4">
            <div className="p-3 bg-black/40 rounded-xl border border-white/5 space-y-2">
              <p className="text-[10px] text-white/40 uppercase font-bold">Last Raw Message</p>
              <code className="block text-[10px] text-blue-300 break-all font-mono">
                {lastRawMessage || "Waiting for data..."}
              </code>
            </div>
            
            <div className="space-y-2">
              <div className="flex justify-between text-xs">
                <span className="text-white/60">Motor Load</span>
                <span>{Math.floor(Math.random() * 40 + 20)}%</span>
              </div>
              <div className="h-1.5 bg-white/5 rounded-full overflow-hidden">
                <div className="h-full bg-blue-500 w-[45%]" />
              </div>
            </div>
            <div className="space-y-2">
              <div className="flex justify-between text-xs">
                <span className="text-white/60">Inverter Temp</span>
                <span>42°C</span>
              </div>
              <div className="h-1.5 bg-white/5 rounded-full overflow-hidden">
                <div className="h-full bg-orange-500 w-[60%]" />
              </div>
            </div>
            <div className="space-y-2">
              <div className="flex justify-between text-xs">
                <span className="text-white/60">Signal Strength</span>
                <span>-65 dBm</span>
              </div>
              <div className="h-1.5 bg-white/5 rounded-full overflow-hidden">
                <div className="h-full bg-green-500 w-[85%]" />
              </div>
            </div>
          </div>
          
          <div className="pt-6 border-t border-white/10">
            <button 
              onClick={analyzeData}
              disabled={isAnalyzing}
              className="w-full bg-purple-600 hover:bg-purple-700 text-white font-bold py-3 rounded-xl transition-all flex items-center justify-center gap-2"
            >
              {isAnalyzing ? <Loader2 className="w-4 h-4 animate-spin" /> : <BrainCircuit className="w-4 h-4" />}
              AI Diagnostics
            </button>
          </div>
        </div>
      </div>
    </motion.div>
  );

  return (
    <div className="min-h-screen bg-[#0a0a0a] text-white font-sans p-4 md:p-8">
      <div className="max-w-6xl mx-auto">
        {/* Header */}
        <header className="flex items-center justify-between mb-8 border-b border-white/10 pb-6">
          <button 
            onClick={() => setView("intro")}
            className="flex items-center gap-3 hover:opacity-80 transition-opacity"
          >
            <div className="p-2 bg-blue-600 rounded-lg">
              <Car className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-2xl font-bold tracking-tight">OSM Telematics</h1>
              <p className="text-[10px] text-white/50 uppercase tracking-widest">Control Center</p>
            </div>
          </button>
          
          <div className="flex items-center gap-4">
            {view !== "intro" && (
              <div className="flex items-center gap-3">
                <button 
                  onClick={() => setView("esp_dashboard")}
                  className={`text-[10px] font-bold uppercase tracking-widest px-3 py-1 rounded-full border transition-all flex items-center gap-2 ${view === 'esp_dashboard' ? 'bg-blue-600 border-blue-500 text-white' : 'bg-white/5 border-white/10 text-white/40 hover:text-white hover:bg-white/10'}`}
                >
                  <Activity className="w-3 h-3" />
                  Live Trace
                </button>
                <button 
                  onClick={() => setView("options")}
                  className="text-xs font-bold uppercase tracking-widest text-white/40 hover:text-white transition-colors"
                >
                  Switch Module
                </button>
              </div>
            )}
            <div className="flex items-center gap-6">
              <div className="text-right hidden sm:block">
                <p className="text-[10px] text-white/40 uppercase tracking-tighter">Socket Status</p>
                <div className={`flex items-center gap-2 ${isConnected ? 'text-green-400' : 'text-red-400'}`}>
                  <span className={`w-1.5 h-1.5 rounded-full ${isConnected ? 'bg-green-400 animate-pulse' : 'bg-red-400'}`} />
                  <span className="text-[10px] font-medium uppercase tracking-widest">{isConnected ? 'Live' : 'Disconnected'}</span>
                </div>
              </div>
              <div className="text-right hidden sm:block">
                <p className="text-[10px] text-white/40 uppercase tracking-tighter">Hardware</p>
                <div className={`flex items-center gap-2 ${lastEspUpdate && (Date.now() - lastEspUpdate < 10000) ? 'text-blue-400' : 'text-white/20'}`}>
                  <span className={`w-1.5 h-1.5 rounded-full ${lastEspUpdate && (Date.now() - lastEspUpdate < 10000) ? 'bg-blue-400 animate-pulse' : 'bg-white/10'}`} />
                  <span className="text-[10px] font-medium uppercase tracking-widest">{lastEspUpdate && (Date.now() - lastEspUpdate < 10000) ? 'Linked' : 'Offline'}</span>
                </div>
              </div>
            </div>
          </div>
        </header>

        <AnimatePresence mode="wait">
          {view === "intro" && renderIntro()}
          {view === "options" && renderOptions()}
          {view === "esp_setup" && renderEspSetup()}
          {view === "esp_dashboard" && renderEspDashboard()}
          {view === "bridge" && (
            <motion.div 
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -20 }}
              className="grid grid-cols-1 lg:grid-cols-3 gap-6"
            >
          {/* Main Controls */}
          <div className="lg:col-span-2 space-y-6">
            <section className="bg-white/5 border border-white/10 rounded-2xl p-6">
              <h2 className="text-lg font-semibold mb-6 flex items-center gap-2">
                <Activity className="w-5 h-5 text-blue-400" />
                Vehicle Parameters
              </h2>
              
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                <div className="space-y-2">
                  <label className="text-xs font-medium text-white/50 uppercase">Vehicle ID</label>
                  <input 
                    name="vehicleId"
                    value={data.vehicleId}
                    onChange={handleInputChange}
                    className="w-full bg-white/5 border border-white/10 rounded-lg px-4 py-2 focus:outline-none focus:border-blue-500 transition-colors"
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-xs font-medium text-white/50 uppercase">Motor Status</label>
                  <select 
                    name="motorStatus"
                    value={data.motorStatus}
                    onChange={handleInputChange}
                    className="w-full bg-white/5 border border-white/10 rounded-lg px-4 py-2 focus:outline-none focus:border-blue-500 transition-colors"
                  >
                    <option value="on" className="bg-[#1a1a1a]">Motor ON</option>
                    <option value="off" className="bg-[#1a1a1a]">Motor OFF</option>
                  </select>
                </div>
                <div className="space-y-2">
                  <label className="text-xs font-medium text-white/50 uppercase">Charging Status</label>
                  <select 
                    name="chargingStatus"
                    value={data.chargingStatus}
                    onChange={handleInputChange}
                    className="w-full bg-white/5 border border-white/10 rounded-lg px-4 py-2 focus:outline-none focus:border-blue-500 transition-colors"
                  >
                    <option value="idle" className="bg-[#1a1a1a]">Idle</option>
                    <option value="charging" className="bg-[#1a1a1a]">Charging</option>
                    <option value="discharging" className="bg-[#1a1a1a]">Discharging</option>
                  </select>
                </div>
                <div className="space-y-2">
                  <label className="text-xs font-medium text-white/50 uppercase">Speed (km/h)</label>
                  <input 
                    type="number"
                    name="speed"
                    value={data.speed}
                    onChange={handleInputChange}
                    className="w-full bg-white/5 border border-white/10 rounded-lg px-4 py-2 focus:outline-none focus:border-blue-500 transition-colors"
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-xs font-medium text-white/50 uppercase">SoC (%)</label>
                  <input 
                    type="number"
                    name="soc"
                    value={data.soc}
                    onChange={handleInputChange}
                    className="w-full bg-white/5 border border-white/10 rounded-lg px-4 py-2 focus:outline-none focus:border-blue-500 transition-colors"
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-xs font-medium text-white/50 uppercase">Range (km)</label>
                  <input 
                    type="number"
                    name="range"
                    value={data.range}
                    onChange={handleInputChange}
                    className="w-full bg-white/5 border border-white/10 rounded-lg px-4 py-2 focus:outline-none focus:border-blue-500 transition-colors"
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-xs font-medium text-white/50 uppercase">Voltage (V)</label>
                  <input 
                    type="number"
                    name="voltage"
                    value={data.voltage}
                    onChange={handleInputChange}
                    className="w-full bg-white/5 border border-white/10 rounded-lg px-4 py-2 focus:outline-none focus:border-blue-500 transition-colors"
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-xs font-medium text-white/50 uppercase">Current (A)</label>
                  <input 
                    type="number"
                    name="current"
                    value={data.current}
                    onChange={handleInputChange}
                    className="w-full bg-white/5 border border-white/10 rounded-lg px-4 py-2 focus:outline-none focus:border-blue-500 transition-colors"
                  />
                </div>
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-medium text-white/50 uppercase">Latitude</label>
                    <button 
                      onClick={useCurrentLocation}
                      disabled={isGettingLocation}
                      className="text-[10px] text-blue-400 hover:text-blue-300 transition-colors flex items-center gap-1 disabled:opacity-50"
                    >
                      {isGettingLocation ? <Loader2 className="w-3 h-3 animate-spin" /> : <MapPin className="w-3 h-3" />}
                      Use GPS
                    </button>
                  </div>
                  <input 
                    type="number"
                    name="latitude"
                    value={data.latitude}
                    onChange={handleInputChange}
                    className="w-full bg-white/5 border border-white/10 rounded-lg px-4 py-2 focus:outline-none focus:border-blue-500 transition-colors"
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-xs font-medium text-white/50 uppercase">Longitude</label>
                  <input 
                    type="number"
                    name="longitude"
                    value={data.longitude}
                    onChange={handleInputChange}
                    className="w-full bg-white/5 border border-white/10 rounded-lg px-4 py-2 focus:outline-none focus:border-blue-500 transition-colors"
                  />
                </div>
              </div>
            </section>

            <div className="flex flex-col gap-4">
              <div className="bg-white/5 border border-white/10 rounded-2xl p-6">
                <div className="flex items-center justify-between mb-4">
                  <h3 className="text-sm font-bold uppercase tracking-wider flex items-center gap-2 text-blue-400">
                    <Clock className="w-4 h-4" />
                    Stream Controls
                  </h3>
                  {loggingStatus !== "idle" && (
                    <div className="flex items-center gap-2">
                      <span className={`w-2 h-2 rounded-full ${loggingStatus === "running" ? "bg-green-500 animate-pulse" : "bg-yellow-500"}`} />
                      <span className="text-[10px] text-white/40 uppercase tracking-widest">
                        {loggingStatus === "running" ? "Streaming" : "Paused"}
                      </span>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <button 
                    onClick={() => setLoggingStatus("running")}
                    disabled={loggingStatus === "running"}
                    className="flex-1 bg-green-600 hover:bg-green-700 text-white font-semibold py-3 px-4 rounded-xl transition-all flex items-center justify-center gap-2 disabled:opacity-30 disabled:cursor-not-allowed"
                  >
                    <Play className="w-4 h-4" />
                    Send
                  </button>
                  <button 
                    onClick={() => setLoggingStatus("paused")}
                    disabled={loggingStatus !== "running"}
                    className="flex-1 bg-yellow-600 hover:bg-yellow-700 text-white font-semibold py-3 px-4 rounded-xl transition-all flex items-center justify-center gap-2 disabled:opacity-30 disabled:cursor-not-allowed"
                  >
                    <Pause className="w-4 h-4" />
                    Pause
                  </button>
                  <button 
                    onClick={() => {
                      setLoggingStatus("idle");
                      setCurrentCsvIndex(0);
                    }}
                    disabled={loggingStatus === "idle"}
                    className="flex-1 bg-red-600 hover:bg-red-700 text-white font-semibold py-3 px-4 rounded-xl transition-all flex items-center justify-center gap-2 disabled:opacity-30 disabled:cursor-not-allowed"
                  >
                    <Square className="w-4 h-4" />
                    Stop
                  </button>
                </div>

                <div className="mt-4 flex flex-wrap items-center justify-between text-[10px] text-white/30 gap-y-2">
                  <div className="flex flex-wrap items-center gap-4">
                    <div className="flex items-center gap-2">
                      <span>Interval:</span>
                      <select 
                        value={loggingInterval} 
                        onChange={(e) => setLoggingInterval(parseInt(e.target.value))}
                        className="bg-transparent border-b border-white/10 focus:outline-none text-white/60"
                      >
                        <option value={100} className="bg-[#0a0a0a]">0.1s (Turbo)</option>
                        <option value={500} className="bg-[#0a0a0a]">0.5s</option>
                        <option value={1000} className="bg-[#0a0a0a]">1s</option>
                        <option value={3000} className="bg-[#0a0a0a]">3s</option>
                        <option value={5000} className="bg-[#0a0a0a]">5s</option>
                        <option value={10000} className="bg-[#0a0a0a]">10s</option>
                      </select>
                    </div>
                    <div className="flex items-center gap-2">
                      <span>Batch Size:</span>
                      <select 
                        value={batchSize} 
                        onChange={(e) => setBatchSize(parseInt(e.target.value))}
                        className="bg-transparent border-b border-white/10 focus:outline-none text-white/60"
                      >
                        <option value={1} className="bg-[#0a0a0a]">1 row</option>
                        <option value={5} className="bg-[#0a0a0a]">5 rows</option>
                        <option value={10} className="bg-[#0a0a0a]">10 rows</option>
                        <option value={20} className="bg-[#0a0a0a]">20 rows</option>
                      </select>
                    </div>
                    {csvData.length > 0 && (
                      <div className="flex items-center gap-4">
                        <span>Progress: {currentCsvIndex} / {csvData.length}</span>
                        {loggingStatus !== "idle" && (
                          <span className="text-blue-400">ETA: {getEstimatedTimeRemaining()}</span>
                        )}
                      </div>
                    )}
                  </div>
                  {lastLogTime && (
                    <span>Last Log: {lastLogTime}</span>
                  )}
                </div>
              </div>

              <div className="flex flex-col sm:flex-row gap-4">
                <button 
                  onClick={analyzeData}
                  disabled={isAnalyzing}
                  className="flex-1 bg-white/10 hover:bg-white/20 text-white font-semibold py-3 px-6 rounded-xl transition-all flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  {isAnalyzing ? <Loader2 className="w-5 h-5 animate-spin" /> : <BrainCircuit className="w-5 h-5" />}
                  Analyze with Gemini
                </button>
                <button 
                  onClick={sendToGoogleSheets}
                  disabled={isSendingToSheet || loggingStatus === "running"}
                  className={`flex-1 ${csvData.length > 0 ? 'bg-blue-600 hover:bg-blue-700' : 'bg-green-600 hover:bg-green-700'} text-white font-semibold py-3 px-6 rounded-xl transition-all flex items-center justify-center gap-2 disabled:opacity-50`}
                >
                  {isSendingToSheet ? <Loader2 className="w-5 h-5 animate-spin" /> : <Fuel className="w-5 h-5" />}
                  {csvData.length > 0 ? `Log CSV Once` : 'Log Once'}
                </button>
              </div>
            </div>

            {/* Cloud Sync Section */}
            <div className="p-6 bg-white/5 border border-white/10 rounded-2xl space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold uppercase tracking-wider flex items-center gap-2 text-green-400">
                  <Cloud className="w-4 h-4" />
                  Cloud Sync Settings
                </h3>
                {isSyncingCan && (
                  <span className="text-[8px] px-2 py-0.5 bg-blue-500/20 text-blue-400 rounded-full animate-pulse font-bold uppercase tracking-widest">
                    Live CAN Sync Active ({bufferCount} buffered)
                  </span>
                )}
              </div>
              
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="space-y-2">
                  <label className="text-[10px] text-white/40 uppercase font-bold">Google Drive Folder ID</label>
                  <input 
                    type="text" 
                    value={googleDriveFolderId}
                    onChange={(e) => setGoogleDriveFolderId(e.target.value)}
                    placeholder="1aBc...XyZ"
                    className="w-full bg-black/40 border border-white/10 rounded-lg px-4 py-2 text-xs focus:border-blue-500 outline-none transition-colors"
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-[10px] text-white/40 uppercase font-bold">File Name Prefix</label>
                  <input 
                    type="text" 
                    value={googleDriveFileName}
                    onChange={(e) => setGoogleDriveFileName(e.target.value)}
                    placeholder="CAN_Log"
                    className="w-full bg-black/40 border border-white/10 rounded-lg px-4 py-2 text-xs focus:border-blue-500 outline-none transition-colors"
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-[10px] text-white/40 uppercase font-bold">Google API Key</label>
                  <input 
                    type="password" 
                    value={googleApiKey}
                    onChange={(e) => setGoogleApiKey(e.target.value)}
                    placeholder="AIza..."
                    className="w-full bg-black/40 border border-white/10 rounded-lg px-4 py-2 text-xs focus:border-blue-500 outline-none transition-colors"
                  />
                </div>
              </div>

              <div className="pt-2 flex flex-wrap gap-4">
                <button 
                  onClick={sendToGoogleSheets}
                  className="flex-1 bg-green-600 hover:bg-green-700 text-white text-xs font-bold py-2 px-4 rounded-lg transition-all flex items-center justify-center gap-2"
                >
                  <RefreshCw className="w-4 h-4" /> Sync Telematics Data
                </button>
                
                <button 
                  onClick={() => setIsSyncingCan(!isSyncingCan)}
                  className={`flex-1 ${isSyncingCan ? 'bg-blue-600 hover:bg-blue-700' : 'bg-white/10 hover:bg-white/20'} text-white text-xs font-bold py-2 px-4 rounded-lg transition-all flex items-center justify-center gap-2`}
                >
                  <Activity className="w-4 h-4" /> {isSyncingCan ? 'Stop CAN Logging' : 'Start Live CAN Logging'}
                </button>
              </div>
              <p className="text-[9px] text-white/20 italic">
                * Live CAN logging appends new rows to a sheet named "CAN_Log" every 5 seconds. Requires Google Sheets API enabled.
              </p>
            </div>

            {/* CSV Upload Section */}
            <div className="mt-8 p-6 bg-white/5 border border-dashed border-white/20 rounded-2xl">
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-sm font-bold uppercase tracking-wider flex items-center gap-2 text-blue-400">
                  <Upload className="w-4 h-4" />
                  Bulk Upload (CSV)
                </h3>
                {csvFileName && (
                  <span className="text-[10px] text-white/40 italic">{csvFileName}</span>
                )}
              </div>
              
              <div className="flex flex-col gap-4">
                {!csvData.length ? (
                  <label className="flex flex-col items-center justify-center w-full h-32 border-2 border-dashed border-white/10 rounded-xl cursor-pointer hover:bg-white/5 transition-colors">
                    <div className="flex flex-col items-center justify-center pt-5 pb-6">
                      <FileText className="w-8 h-8 text-white/20 mb-2" />
                      <p className="text-xs text-white/40">Click to upload CSV or Trace file</p>
                      <p className="text-[10px] text-white/20 mt-1">Supports standard CSV or PCAN-View .trc/.txt formats</p>
                    </div>
                    <input type="file" className="hidden" accept=".csv,.txt,.trc" onChange={handleCsvUpload} />
                  </label>
                ) : (
                  <div className="space-y-4">
                    <div className="bg-black/40 rounded-lg p-3 max-h-32 overflow-auto">
                      <table className="w-full text-[10px] text-left">
                        <thead>
                          <tr className="text-white/40 border-b border-white/5">
                            <th className="pb-1">ID</th>
                            <th className="pb-1">Speed</th>
                            <th className="pb-1">SoC</th>
                            <th className="pb-1">Range</th>
                          </tr>
                        </thead>
                        <tbody>
                          {csvData.slice(0, 5).map((row, i) => (
                            <tr key={i} className="border-b border-white/5">
                              <td className="py-1">{row.vehicleId}</td>
                              <td className="py-1">{row.speed}</td>
                              <td className="py-1">{row.soc}%</td>
                              <td className="py-1">{row.range}km</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      {csvData.length > 5 && (
                        <p className="text-[8px] text-white/20 mt-1 text-center italic">...and {csvData.length - 5} more rows</p>
                      )}
                    </div>
                    <div className="flex gap-2">
                      <button 
                        onClick={() => { setCsvData([]); setCsvFileName(null); }}
                        className="flex-1 bg-white/10 hover:bg-white/20 text-white text-xs font-semibold py-2 px-4 rounded-lg transition-all"
                      >
                        Clear CSV Data
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>

            <AnimatePresence>
              {status && (
                <motion.div 
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -10 }}
                  className={`p-4 rounded-xl flex flex-col gap-2 ${
                    status.type === "success" ? "bg-green-500/10 text-green-400 border border-green-500/20" : 
                    status.type === "loading" ? "bg-blue-500/10 text-blue-400 border border-blue-500/20" :
                    "bg-red-500/10 text-red-400 border border-red-500/20"
                  }`}
                >
                  <div className="flex items-center gap-3">
                    {status.type === "success" ? <CheckCircle2 className="w-5 h-5" /> : 
                     status.type === "loading" ? <Loader2 className="w-5 h-5 animate-spin" /> :
                     <AlertTriangle className="w-5 h-5" />}
                    <p className="text-sm font-medium">{status.message}</p>
                  </div>
                  {status.url && (
                    <div className="mt-2 pt-2 border-t border-white/5 text-[10px] opacity-60 break-all">
                      <span className="font-bold uppercase mr-2">Forwarding To:</span>
                      {status.url}
                    </div>
                  )}
                  {status.details && typeof status.details === 'string' && (
                    <div className="mt-2 p-2 bg-black/40 border border-white/5 rounded text-[10px] opacity-60 font-mono break-all">
                      <span className="font-bold uppercase mr-2">Details:</span>
                      {status.details}
                    </div>
                  )}
                  {status.details?.instruction && (
                    <div className="mt-2 p-2 bg-blue-500/10 border border-blue-500/20 rounded text-[10px] text-blue-300">
                      <span className="font-bold uppercase mr-2">Instruction:</span>
                      {status.details.instruction}
                    </div>
                  )}
                  {status.details?.fix && (
                    <div className="mt-2 p-2 bg-green-500/10 border border-green-500/20 rounded text-[10px] text-green-300 font-mono">
                      <span className="font-bold uppercase mr-2">Fix:</span>
                      {status.details.fix}
                    </div>
                  )}
                  {status.details && !status.details.instruction && (
                    <div className="mt-1 text-[10px] opacity-40 italic">
                      Response: {typeof status.details === 'string' ? status.details : JSON.stringify(status.details)}
                    </div>
                  )}
                  {status.message.includes("Hardware Connection Lost") && (
                    <button 
                      onClick={() => {
                        setStatus(null);
                        connectSerial();
                      }}
                      className="mt-2 w-full bg-red-500/20 hover:bg-red-500/40 text-red-400 text-[10px] font-bold py-2 rounded-lg border border-red-500/20 transition-all flex items-center justify-center gap-2"
                    >
                      <RefreshCw className="w-3 h-3" /> Reconnect Hardware
                    </button>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Sidebar / Analysis */}
          <div className="space-y-6">
            {/* Live CAN Stream (Added for visibility in bridge view) */}
            <section className="bg-white/5 border border-white/10 rounded-2xl p-6 h-[400px] flex flex-col shadow-xl shadow-blue-500/5">
              <h3 className="text-sm font-bold uppercase tracking-widest mb-4 text-blue-400 flex items-center gap-2">
                <Activity className="w-4 h-4 animate-pulse" />
                Live CAN Stream
              </h3>
              <div className="flex-1 bg-black/40 rounded-xl p-4 font-mono text-[10px] overflow-auto space-y-1 custom-scrollbar">
                <div className="text-blue-400/60 border-b border-white/5 pb-1 mb-2 flex justify-between sticky top-0 bg-black/40 backdrop-blur-sm">
                  <span className="w-28">TIME</span>
                  <span className="w-16">ID</span>
                  <span className="flex-1">DATA</span>
                  <span className="w-8 text-right">SRC</span>
                </div>
                {canTrace.length === 0 ? (
                  <div className="h-full flex items-center justify-center text-white/10 italic text-center px-4">
                    Waiting for live CAN frames from ESP32, Bluetooth, or Serial...
                  </div>
                ) : (
                  canTrace.map((frame, i) => (
                    <div key={i} className={`flex justify-between items-center ${i === 0 ? 'text-white' : 'text-white/40'} border-b border-white/5 py-1`}>
                      <span className="w-28">{frame.timestamp}</span>
                      <span className="w-16 text-blue-400 font-bold">{frame.id}</span>
                      <span className="flex-1 truncate font-mono">{frame.data}</span>
                      <span className={`w-8 text-right text-[7px] font-bold px-1 rounded ${
                        frame.source === 'PCAN' ? 'bg-purple-500/20 text-purple-400' : 
                        frame.source === 'SLCAN' ? 'bg-blue-500/20 text-blue-400' : 
                        'bg-green-500/20 text-green-400'
                      }`}>
                        {frame.source ? frame.source.substring(0, 1) : 'E'}
                      </span>
                    </div>
                  ))
                )}
              </div>
              <div className="mt-4 pt-4 border-t border-white/10 flex items-center justify-between">
                <span className="text-[10px] text-white/40 uppercase tracking-widest">Frames: {canTrace.length}</span>
                <button 
                  onClick={() => setCanTrace([])}
                  className="text-[10px] text-red-400/60 hover:text-red-400 uppercase tracking-widest transition-colors"
                >
                  Clear Trace
                </button>
              </div>
            </section>

            <section className="bg-blue-500/5 border border-blue-500/20 rounded-2xl p-6">
              <h2 className="text-sm font-bold uppercase tracking-wider mb-4 flex items-center gap-2 text-blue-400">
                <BrainCircuit className="w-4 h-4" />
                ESP32 CAN Integration
              </h2>
              <div className="text-[10px] text-white/60 space-y-2">
                <p>1. Connect ESP32 to CAN Transceiver</p>
                <p>2. Use HTTP POST to send JSON to:</p>
                <div className="space-y-2">
                  <code className="block bg-black/40 p-2 rounded text-blue-300 break-all">
                    {window.location.origin}/api/telematics
                  </code>
                  <p className="text-[9px] text-green-400/80 italic">
                    💡 Pro Tip: Add <code className="bg-green-500/20 px-1 rounded">?sync=true</code> to the URL to send data directly to Google Sheets!
                  </p>
                </div>
                <p>3. Payload structure:</p>
                <pre className="bg-black/40 p-2 rounded text-[8px] text-white/40">
                  {`{
  "vehicleId": "EV-01",
  "speed": 45,
  "soc": 82,
  "range": 310,
  "voltage": 398,
  "current": -12,
  "motorStatus": "on",
  "chargingStatus": "discharging"
}`}
                </pre>
              </div>
            </section>

            <section className="bg-green-500/5 border border-green-500/20 rounded-2xl p-6">
              <h2 className="text-sm font-bold uppercase tracking-wider mb-4 flex items-center gap-2 text-green-400">
                <Fuel className="w-4 h-4" />
                Google Sheets Setup
              </h2>
              <div className="text-[10px] text-white/60 space-y-2">
                <p>1. Create a Google Sheet</p>
                <p>2. Go to Extensions &gt; Apps Script</p>
                <p>3. Paste the Apps Script code (see instructions)</p>
                <p>4. Deploy as "Web App" (Anyone has access)</p>
                <p>5. Add the URL to GOOGLE_SHEET_URL in Secrets</p>
              </div>
            </section>

            <section className="bg-white/5 border border-white/10 rounded-2xl p-6 h-full flex flex-col">
              <h2 className="text-lg font-semibold mb-4 flex items-center gap-2">
                <BrainCircuit className="w-5 h-5 text-purple-400" />
                Gemini Insights
              </h2>
              
              <div className="flex-1 overflow-auto min-h-[200px] bg-black/20 rounded-xl p-4 text-sm leading-relaxed text-white/80">
                {analysis ? (
                  <motion.div
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                  >
                    {analysis}
                  </motion.div>
                ) : (
                  <div className="h-full flex flex-col items-center justify-center text-center text-white/30 italic">
                    <BrainCircuit className="w-12 h-12 mb-2 opacity-10" />
                    <p>Run analysis to see vehicle insights</p>
                  </div>
                )}
              </div>

              <div className="mt-6 pt-6 border-t border-white/10 space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-white/60 text-sm">
                    <Battery className="w-4 h-4" />
                    <span>SoC</span>
                  </div>
                  <span className="text-sm font-mono">{data.soc}%</span>
                </div>
                <div className="w-full bg-white/5 h-1.5 rounded-full overflow-hidden">
                  <div 
                    className={`h-full transition-all duration-500 ${data.soc < 20 ? 'bg-red-500' : 'bg-green-500'}`} 
                    style={{ width: `${data.soc}%` }}
                  />
                </div>

                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-white/60 text-sm">
                    <Activity className="w-4 h-4" />
                    <span>Range</span>
                  </div>
                  <span className="text-sm font-mono">{data.range} km</span>
                </div>
                <div className="w-full bg-white/5 h-1.5 rounded-full overflow-hidden">
                  <div 
                    className="bg-blue-500 h-full transition-all duration-500" 
                    style={{ width: `${Math.min(100, (data.range / 500) * 100)}%` }}
                  />
                </div>

                <div className="flex items-center justify-between text-[10px] text-white/40 font-mono">
                  <span>{data.voltage}V</span>
                  <span>{data.current}A</span>
                  <span className="uppercase">{data.chargingStatus}</span>
                </div>
              </div>
            </section>
          </div>
        </motion.div>
      )}
    </AnimatePresence>

        {/* Footer Info */}
        <footer className="mt-12 pt-8 border-t border-white/10 flex flex-col sm:flex-row items-center justify-between gap-4 text-white/30 text-xs uppercase tracking-widest">
          <div className="flex items-center gap-4">
            <div className="flex items-center gap-1">
              <MapPin className="w-3 h-3" />
              <span>{data.latitude.toFixed(4)}, {data.longitude.toFixed(4)}</span>
            </div>
            <div className="flex items-center gap-1">
              <Power className="w-3 h-3" />
              <span>{data.motorStatus}</span>
            </div>
            <div className="flex items-center gap-1">
              <Clock className="w-3 h-3" />
              <span>{view.replace("_", " ")}</span>
            </div>
          </div>
          <div>
            Last Sync: {new Date(data.timestamp).toLocaleTimeString()}
          </div>
        </footer>
      </div>
    </div>
  );
}
