/**
 * Google Apps Script for Gemini Telematics Bridge (v2.0)
 * 
 * This script handles incoming telematics data from the bridge and logs it to Google Sheets.
 * 
 * SETUP INSTRUCTIONS:
 * 1. Go to https://script.google.com
 * 2. Create a new project named "Telematics Bridge".
 * 3. Delete any existing code and paste this entire script.
 * 4. Click "Deploy" -> "New Deployment".
 * 5. Select type "Web App".
 * 6. Description: "Telematics Bridge v2"
 * 7. Execute as: "Me" (Your email)
 * 8. Who has access: "Anyone" (CRITICAL: Do not select "Anyone with Google Account")
 * 9. Click "Deploy".
 * 10. Copy the "Web App URL" (it ends in /exec).
 * 11. Paste this URL into your application's .env file as GOOGLE_SHEET_URL.
 */

function doPost(e) {
  const logData = {
    timestamp: new Date().toISOString(),
    status: "received",
    error: null
  };

  try {
    if (!e || !e.postData || !e.postData.contents) {
      throw new Error("No data received in post body.");
    }

    const contents = JSON.parse(e.postData.contents);
    let spreadsheetId = contents.spreadsheetId;
    const sheetName = contents.sheetName || "Telematics";
    
    if (!spreadsheetId) {
      throw new Error("Missing 'spreadsheetId' in the request payload.");
    }

    // Robust ID Extraction: If the user pasted a full URL, extract the ID
    if (spreadsheetId.includes("docs.google.com/spreadsheets/d/")) {
      const match = spreadsheetId.match(/\/d\/([a-zA-Z0-9-_]+)/);
      if (match && match[1]) {
        spreadsheetId = match[1];
      }
    }

    // Attempt to open the spreadsheet
    let ss;
    try {
      ss = SpreadsheetApp.openById(spreadsheetId);
    } catch (err) {
      throw new Error("Could not open spreadsheet. Please ensure:\n1. The ID is correct: " + spreadsheetId + "\n2. You have shared the spreadsheet with the account running this script.\n3. The ID is not a full URL (though we tried to fix that).");
    }

    if (!ss) {
      throw new Error("SpreadsheetApp.openById returned null for ID: " + spreadsheetId);
    }

    let sheet = ss.getSheetByName(sheetName);
    
    // Create sheet if it doesn't exist
    if (!sheet) {
      sheet = ss.insertSheet(sheetName);
      // Add headers based on data type
      if (contents.isRawData) {
        sheet.appendRow(["Timestamp", "CAN ID", "DLC", "B0", "B1", "B2", "B3", "B4", "B5", "B6", "B7", "Cycle Time"]);
      } else {
        sheet.appendRow(["Timestamp", "Vehicle ID", "Speed", "SoC", "Voltage", "Current", "Latitude", "Longitude"]);
      }
      // Freeze the header row
      sheet.setFrozenRows(1);
    }

    // ROLLING LOG LOGIC: Prevent hitting the 10M cell limit
    // If the sheet exceeds 50,000 rows, delete the oldest 5,000 rows (excluding header)
    const MAX_ROWS = 50000;
    const DELETE_COUNT = 5000;
    const currentRows = sheet.getLastRow();
    
    if (currentRows > MAX_ROWS) {
      console.log("Sheet " + sheetName + " is full (" + currentRows + " rows). Deleting oldest " + DELETE_COUNT + " rows.");
      sheet.deleteRows(2, DELETE_COUNT);
    }

    // WORKBOOK-WIDE CELL LIMIT CHECK (10M Cells)
    // If the total cell count is above 9M, delete 10,000 rows from the current sheet
    const totalCells = ss.getSheets().reduce((acc, s) => acc + (s.getMaxRows() * s.getMaxColumns()), 0);
    if (totalCells > 9000000) {
      console.log("Workbook is near 10M cell limit (" + totalCells + "). Deleting 10,000 rows from " + sheetName);
      if (sheet.getLastRow() > 10001) {
        sheet.deleteRows(2, 10000);
      }
    }

    // Handle Batch Data (Raw CAN Frames)
    if (contents.isRawData && Array.isArray(contents.data)) {
      if (contents.data.length === 0) {
        return createJsonResponse("success", "No data to log (empty batch)", sheetName);
      }

      const rows = contents.data.map(f => [
        f.timestamp || new Date().toISOString(), 
        f.canId || "0x000", 
        f.dlc || 0, 
        f.b0 || "00", f.b1 || "00", f.b2 || "00", f.b3 || "00", 
        f.b4 || "00", f.b5 || "00", f.b6 || "00", f.b7 || "00", 
        f.cycleTime || "-"
      ]);
      
      sheet.getRange(sheet.getLastRow() + 1, 1, rows.length, rows[0].length).setValues(rows);
      trimSheet(sheet);
      
      return createJsonResponse("success", "Logged " + rows.length + " raw CAN frames", sheetName);
    }

    // Handle Single Telematics Entry (Dashboard Stats)
    sheet.appendRow([
      new Date().toISOString(),
      contents.vehicleId || "Unknown",
      contents.speed || 0,
      contents.soc || 0,
      contents.voltage || 0,
      contents.current || 0,
      contents.latitude || 0,
      contents.longitude || 0
    ]);
    trimSheet(sheet);

    return createJsonResponse("success", "Data appended successfully", sheetName);

  } catch (error) {
    console.error("Apps Script Error:", error.toString());
    let errorMsg = error.toString();
    if (errorMsg.includes("10000000 cells")) {
      errorMsg = "Spreadsheet is full (10M cell limit). Please use a new Spreadsheet ID or delete old sheets.";
    }
    return createJsonResponse("error", errorMsg);
  }
}

/**
 * Helper to create a JSON response
 */
function createJsonResponse(result, message, sheet) {
  const response = {
    "result": result,
    "message": message
  };
  if (sheet) response.sheet = sheet;
  if (result === "error") response.error = message;
  
  return ContentService.createTextOutput(JSON.stringify(response))
    .setMimeType(ContentService.MimeType.JSON);
}

/**
 * Trims a sheet to only the necessary rows and columns to save cell space.
 */
function trimSheet(sheet) {
  const maxRows = sheet.getMaxRows();
  const lastRow = sheet.getLastRow();
  const maxCols = sheet.getMaxColumns();
  const lastCol = sheet.getLastCol();

  if (maxRows > lastRow + 1) {
    sheet.deleteRows(lastRow + 1, maxRows - lastRow - 1);
  }
  if (maxCols > lastCol) {
    sheet.deleteColumns(lastCol + 1, maxCols - lastCol);
  }
}

/**
 * Test function to verify permissions manually in the editor
 */
function testPermissions() {
  const testId = "PASTE_YOUR_SPREADSHEET_ID_HERE_TO_TEST";
  try {
    const ss = SpreadsheetApp.openById(testId);
    Logger.log("Successfully opened spreadsheet: " + ss.getName());
  } catch (e) {
    Logger.log("Failed to open spreadsheet: " + e.toString());
  }
}
