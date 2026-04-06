/**
 * Google Apps Script for Gemini Telematics Bridge (Drive Storage v1.1)
 * 
 * This script saves telematics data (Stats and Raw CAN) as CSV files in a Google Drive folder.
 * 
 * SETUP INSTRUCTIONS:
 * 1. Go to https://script.google.com
 * 2. Create a new project named "Telematics Drive Bridge".
 * 3. Paste this entire script into the editor.
 * 4. Paste your Folder ID into the FOLDER_ID constant below.
 * 5. Click "Deploy" -> "New Deployment".
 * 6. Select type "Web App".
 * 7. Execute as: "Me" (Your email).
 * 8. Who has access: "Anyone" (CRITICAL: Do not select "Anyone with Google Account").
 * 9. Click "Deploy" and authorize the script.
 * 10. Copy the "Web App URL" and update your .env file as GOOGLE_SHEET_URL.
 */

// PASTE YOUR FOLDER ID HERE (From the Google Drive URL)
const FOLDER_ID = "1FtWJBFS9MiJB7y5pYf8PWCky0rkGFXce".trim();

function getPreciseTimestamp(dateInput) {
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
  return year + "-" + month + "-" + day + " " + hours + ":" + minutes + ":" + seconds + "." + ms;
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    // Wait for up to 30 seconds for other processes to finish.
    lock.waitLock(30000);
    
    if (!e || !e.postData || !e.postData.contents) {
      throw new Error("No data received in post body.");
    }

    const contents = JSON.parse(e.postData.contents);
    const vehicleId = (contents.vehicleId || "Unknown").toString().trim();
    const isRawData = contents.isRawData === true;
    const payloadFolderId = contents.folderId || FOLDER_ID;
    
    // FORCE filename to be strictly based on vehicleId to ensure separate files
    const sanitizedVehicleId = vehicleId.replace(/[/\\?%*:|"<>]/g, '-');
    const fileName = sanitizedVehicleId + ".trc";

    // Get the destination folder
    let folder;
    try {
      folder = DriveApp.getFolderById(payloadFolderId);
    } catch (err) {
      const userEmail = Session.getActiveUser().getEmail();
      throw new Error("Could not find folder with ID: " + payloadFolderId + ". \n\n" +
                      "POSSIBLE REASONS:\n" +
                      "1. The account '" + userEmail + "' does not have access to this folder.\n" +
                      "2. The Folder ID is incorrect.\n" +
                      "3. The folder has been deleted.\n\n" +
                      "Please share the folder with '" + userEmail + "' as an Editor.");
    }
    
    // Find or create the file
    let file;
    let lastIndex = 0;
    const files = folder.getFilesByName(fileName);
    
    if (files.hasNext()) {
      file = files.next();
      const currentContent = file.getBlob().getDataAsString();
      
      // Extract last index from current content
      const lines = currentContent.trim().split("\n");
      if (lines.length > 0) {
        const lastLine = lines[lines.length - 1];
        const match = lastLine.match(/^\s*(\d+)\)/);
        if (match) {
          lastIndex = parseInt(match[1]);
        }
      }

      // Re-generate newContent with correct indices starting from lastIndex
      if (Array.isArray(contents.data)) {
        newContent = contents.data.map((f, i) => {
          const ts = getPreciseTimestamp(f.timestamp);
          const id = (f.canId || "0x000").replace("0x", "").toUpperCase().padStart(8, '0');
          const dlc = (f.dlc || 0).toString().padStart(3, ' ');
          const dataBytes = [f.b0, f.b1, f.b2, f.b3, f.b4, f.b5, f.b6, f.b7].map(b => (b || "00").toUpperCase()).join(" ");
          const cycle = (f.cycleTime || "-").toString().padStart(8, ' ');
          const lat = (f.latitude || contents.latitude || "0.0000").toString().padEnd(20, ' ');
          const lng = (f.longitude || contents.longitude || "0.0000").toString().padEnd(20, ' ');
          const index = (lastIndex + i + 1).toString().padStart(7, ' ') + ") ";
          
          // Format: Index) Timestamp ID DLC Data Cycle Lat Lng
          return "  " + index + "  " + ts + "  " + id + "  " + dlc + "  " + dataBytes + "  " + cycle + "  " + lat + "  " + lng;
        }).join("\n") + "\n";
      }

      file.setContent(currentContent + newContent);
    } else {
      // Create new file with TRC-style headers
      // Alignment guide:
      // ; Index)  Timestamp (ms)           ID (hex)  DLC  Data Bytes (hex)         Cycle     Lat                   Lng
      //   12345)  2026-04-06 09:49:11.859  18FF025A    8  5E 9F 14 00 00 66 E6 64      559  28.3266               77.3601
      
      // Initial newContent for a new file starts from index 1
      if (Array.isArray(contents.data)) {
        newContent = contents.data.map((f, i) => {
          const ts = getPreciseTimestamp(f.timestamp);
          const id = (f.canId || "0x000").replace("0x", "").toUpperCase().padStart(8, '0');
          const dlc = (f.dlc || 0).toString().padStart(3, ' ');
          const dataBytes = [f.b0, f.b1, f.b2, f.b3, f.b4, f.b5, f.b6, f.b7].map(b => (b || "00").toUpperCase()).join(" ");
          const cycle = (f.cycleTime || "-").toString().padStart(8, ' ');
          const lat = (f.latitude || contents.latitude || "0.0000").toString().padEnd(20, ' ');
          const lng = (f.longitude || contents.longitude || "0.0000").toString().padEnd(20, ' ');
          const index = (i + 1).toString().padStart(7, ' ') + ") ";
          return "  " + index + "  " + ts + "  " + id + "  " + dlc + "  " + dataBytes + "  " + cycle + "  " + lat + "  " + lng;
        }).join("\n") + "\n";
      }

      let headers = ";  Telematics Trace File\n" +
                    ";  Generated: " + getPreciseTimestamp() + "\n" +
                    ";  Vehicle ID: " + vehicleId + "\n" +
                    ";----------------------------------------------------------------------------------------------------------------------------------\n" +
                    ";   Index)  Timestamp (ms)           ID (hex)  DLC  Data Bytes (hex)         Cycle     Lat                   Lng\n" +
                    ";----------------------------------------------------------------------------------------------------------------------------------\n";
      file = folder.createFile(fileName, headers + newContent);
    }

    return createResponse("success", "Data saved to Drive: " + fileName, fileName);

  } catch (error) {
    console.error("Apps Script Error:", error.toString());
    return createResponse("error", error.toString());
  }
}

/**
 * Helper to create a JSON response
 */
function createResponse(result, message, fileName) {
  const response = {
    "result": result,
    "message": message
  };
  if (fileName) response.file = fileName;
  
  return ContentService.createTextOutput(JSON.stringify(response))
    .setMimeType(ContentService.MimeType.JSON);
}

/**
 * FORCE AUTHORIZATION: Run this function to force the permission popup.
 * This function has no error handling, so it will force Google to ask for permission.
 */
function FORCE_AUTHORIZE() {
  const folder = DriveApp.getFolderById(FOLDER_ID);
  Logger.log("Success! You can now run testFolderAccess.");
}

/**
 * Test function to verify Folder ID and permissions manually in the editor.
 */
function testFolderAccess() {
  try {
    const folder = DriveApp.getFolderById(FOLDER_ID);
    Logger.log("✅ Successfully accessed folder: " + folder.getName());
    
    // Try creating a small test file
    const testFile = folder.createFile("test_connection.txt", "Connection test successful at " + new Date().toISOString());
    Logger.log("✅ Successfully created test file: " + testFile.getName());
    
    // Clean up
    testFile.setTrashed(true);
    Logger.log("✅ Cleaned up test file.");
    
  } catch (e) {
    Logger.log("❌ FAILED: " + e.toString());
  }
}
