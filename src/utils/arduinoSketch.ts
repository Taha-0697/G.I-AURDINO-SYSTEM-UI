export const ARDUINO_SKETCH = `#include <Wire.h>
#include <LiquidCrystal_I2C.h>
#include <Adafruit_INA219.h>
#include <EEPROM.h>

// LCD Setup - 20x4
const byte LCD_ADDRS[] = {0x27, 0x3F, 0x20, 0x38};
LiquidCrystal_I2C *lcdPtr = nullptr;
#define lcd (*lcdPtr)

// INA219 sensor setup
const byte INA_ADDRS[] = {0x40, 0x41, 0x44, 0x45};
Adafruit_INA219 *ina219 = nullptr;

// Arduino UNO Pins
const int START_BTN = 5;
const int RESET_BTN = 2;          
const int COUNTER_RESET_BTN = 4;  

// Output Pins (Relays)
const int TEST_RELAY_1 = 7;       
const int TEST_RELAY_2 = 3;       
const int PASS_RELAY = 6;         
const int FAIL_RELAY = 9;         
const int ALARM_RELAY = 8;        

const int RELAY_ON = LOW;
const int RELAY_OFF = HIGH;

// Power limits for individual stages (18W and 5W bulbs)
const float MIN_W_10 = 16.8;
const float MAX_W_10 = 19.0;

const float MIN_W_5  = 4.4;
const float MAX_W_5  = 6.5;

const float SHORT_LIMIT = 4.5;             
const unsigned long SHORT_DELAY = 250;     

const unsigned long FLICKER_TIME = 5000;
const unsigned long STEADY_TIME = 5000;
const unsigned long FLASH_INTERVAL = 500;
const unsigned long DISPLAY_INTERVAL = 250;
const unsigned long SERIAL_INTERVAL = 500;
const unsigned long LONG_PRESS = 3000;

enum TestState { IDLE, TEST_10W_FLICKER, TEST_10W_STEADY, TEST_5W_STEADY, TEST_COMBINED, PASS, FAIL };
TestState state = IDLE;

const char* getStateName(TestState s) {
  switch(s) {
    case IDLE: return "IDLE";
    case TEST_10W_FLICKER: return "TEST_18W_FLICKER";
    case TEST_10W_STEADY: return "TEST_18W_STEADY";
    case TEST_5W_STEADY: return "TEST_5W_STEADY";
    case TEST_COMBINED: return "TEST_COMBINED";
    case PASS: return "PASS";
    case FAIL: return "FAIL";
    default: return "UNKNOWN";
  }
}

unsigned long testStart = 0;
unsigned long lastFlash = 0;
unsigned long alarmFlashTimer = 0;
unsigned long highCurrentStart = 0;
unsigned long relayOffStart = 0;     
unsigned long lastDisplay = 0;
unsigned long lastSerial = 0;
int failFlashCount = 0;

bool testRelay1State = false;
bool testRelay2State = false;
bool alarmRelayState = false;

float sumVoltage = 0;
float sumCurrent = 0;
float sumPower = 0;
int samples = 0;

float busV = 0;
float shuntMV = 0;
float rawCurrent = 0;
float voltage = 0;
float current = 0;
float watts = 0;

unsigned int passCount = 0;
unsigned int failCount = 0;
unsigned int pass18W = 0;
unsigned int fail18W = 0;
unsigned int pass5W = 0;
unsigned int fail5W = 0;

void relay1On()  { digitalWrite(TEST_RELAY_1, RELAY_ON);  testRelay1State = true;  }
void relay1Off() { digitalWrite(TEST_RELAY_1, RELAY_OFF); testRelay1State = false; }
void relay2On()  { digitalWrite(TEST_RELAY_2, RELAY_ON);  testRelay2State = true;  }
void relay2Off() { digitalWrite(TEST_RELAY_2, RELAY_OFF); testRelay2State = false; }
void allRelaysOff() { relay1Off(); relay2Off(); }

bool i2cPresent(byte addr) {
  Wire.beginTransmission(addr);
  return Wire.endTransmission() == 0;
}

bool initLCD() {
  byte numAddrs = sizeof(LCD_ADDRS) / sizeof(LCD_ADDRS[0]);
  for (byte i = 0; i < numAddrs; i++) {
    if (i2cPresent(LCD_ADDRS[i])) {
      lcdPtr = new LiquidCrystal_I2C(LCD_ADDRS[i], 20, 4);
      lcd.init();
      lcd.backlight();
      lcd.clear();
      Serial.print(F("[INFO] LCD found at address: 0x"));
      Serial.println(LCD_ADDRS[i], HEX);
      return true;
    }
  }
  Serial.println(F("[ERROR] LCD not found on any address!"));
  return false;
}

bool initINA219() {
  byte numAddrs = sizeof(INA_ADDRS) / sizeof(INA_ADDRS[0]);
  for (byte i = 0; i < numAddrs; i++) {
    if (!i2cPresent(INA_ADDRS[i])) continue;
    if (ina219) { delete ina219; ina219 = nullptr; }
    ina219 = new Adafruit_INA219(INA_ADDRS[i]);
    if (ina219->begin()) {
      Serial.print(F("[INFO] INA219 found and initialized at address: 0x"));
      Serial.println(INA_ADDRS[i], HEX);
      return true;
    }
  }
  Serial.println(F("[ERROR] INA219 sensor not found!"));
  return false;
}

void showValues() {
  if (lcdPtr == nullptr) return;
  
  // Row 1: Voltage & Current
  lcd.setCursor(0, 0);
  lcd.print(F("V:")); lcd.print(voltage, 2);
  lcd.print(F("V I:")); lcd.print(current, 2);
  lcd.print(F("A    "));

  // Row 2: Power
  lcd.setCursor(0, 1);
  lcd.print(F("POWER:")); lcd.print(watts, 2);
  lcd.print(F("W        "));

  // Row 3: Individual bulb stats (18:P/F 5:P/F) - forced column 0
  lcd.setCursor(0, 2);
  lcd.print(F("18:P")); lcd.print(pass18W); lcd.print(F("/F")); lcd.print(fail18W);
  lcd.print(F(" 5:P")); lcd.print(pass5W); lcd.print(F("/F")); lcd.print(fail5W);
  lcd.print(F("    "));

  // Row 4: Cumulative totals & Voltage - forced column 0
  lcd.setCursor(0, 3);
  lcd.print(F("P:")); lcd.print(passCount);
  lcd.print(F(" F:")); lcd.print(failCount);
  lcd.print(F(" V:")); lcd.print(voltage, 2);
  lcd.print(F("V  "));
}

void saveCounters() {
  EEPROM.put(0, passCount);
  EEPROM.put(2, failCount);
  EEPROM.put(4, pass18W);
  EEPROM.put(6, fail18W);
  EEPROM.put(8, pass5W);
  EEPROM.put(10, fail5W);
}

void clearAlarm() {
  allRelaysOff();
  alarmRelayState = false;
  digitalWrite(ALARM_RELAY, RELAY_OFF);
  digitalWrite(PASS_RELAY, RELAY_OFF);
  digitalWrite(FAIL_RELAY, RELAY_OFF);
  state = IDLE;
  Serial.println(F("[INFO] Alarm cleared. System Ready."));

  if (lcdPtr != nullptr) {
    lcd.clear();
    showValues();
  }
}

void resetCounters() {
  allRelaysOff();
  alarmRelayState = false;
  digitalWrite(ALARM_RELAY, RELAY_OFF);
  digitalWrite(PASS_RELAY, RELAY_OFF);
  digitalWrite(FAIL_RELAY, RELAY_OFF);
  state = IDLE;

  passCount = 0;
  failCount = 0;
  pass18W = 0;
  fail18W = 0;
  pass5W = 0;
  fail5W = 0;
  saveCounters();
  Serial.println(F("[INFO] Counters reset to 0."));

  if (lcdPtr != nullptr) {
    lcd.clear();
    lcd.setCursor(0, 0);
    lcd.print(F("COUNTER RESET"));
    delay(500); 
    lcd.clear();
    showValues();
  }
}

void startTest() {
  sumVoltage = 0;
  sumCurrent = 0;
  sumPower = 0;
  samples = 0;
  highCurrentStart = 0;
  relayOffStart = 0;
  failFlashCount = 0;

  allRelaysOff();
  state = TEST_10W_FLICKER;
  testStart = millis();
  lastFlash = millis();

  digitalWrite(PASS_RELAY, RELAY_OFF);
  digitalWrite(FAIL_RELAY, RELAY_OFF);
  digitalWrite(ALARM_RELAY, RELAY_OFF);

  Serial.println(F("[TEST] Starting Test Sequence: 18W Flicker Stage..."));

  if (lcdPtr != nullptr) {
    lcd.clear();
    lcd.setCursor(0, 0);
    lcd.print(F("TEST 18W START..."));
  }
}

void triggerFailSequence(const char *message, int bulbId) {
  allRelaysOff();
  state = FAIL;
  failCount++; 
  
  if (bulbId == 1) {
    fail18W++;
  } else if (bulbId == 2) {
    fail5W++;
  } else {
    fail18W++;
    fail5W++;
  }
  saveCounters();

  digitalWrite(FAIL_RELAY, RELAY_ON);
  digitalWrite(PASS_RELAY, RELAY_OFF);
  
  alarmFlashTimer = millis();
  alarmRelayState = true;
  digitalWrite(ALARM_RELAY, RELAY_ON);
  failFlashCount = 0;

  Serial.print(F("[FAIL] "));
  Serial.println(message);
  Serial.print(F("[FAIL] Power at fault: "));
  Serial.print(watts, 2);
  Serial.println(F(" W"));

  if (lcdPtr != nullptr) {
    lcd.clear();
    lcd.setCursor(0, 0); lcd.print(message);
    lcd.setCursor(0, 1); lcd.print(F("P:")); lcd.print(watts, 2); lcd.print(F("W"));
    showValues();
  }
}

void checkShortFault(int bulbId) {
  if (!testRelay1State && !testRelay2State) {
    if (current > 0.4) {
      if (relayOffStart == 0) {
        relayOffStart = millis();
      } else if (millis() - relayOffStart >= 150) { 
        triggerFailSequence("FAULT: RELAY WELDED/STUCK!", bulbId);
        relayOffStart = 0;
        return;
      }
    } else {
      relayOffStart = 0;
    }
  } else {
    relayOffStart = 0;
  }

  if (current > SHORT_LIMIT) {
    if (highCurrentStart == 0) {
      highCurrentStart = millis(); 
    } else if (millis() - highCurrentStart >= SHORT_DELAY) {
      if (bulbId == 1) {
        triggerFailSequence("SHORT CIRCUIT (18W)!", 1);
      } else if (bulbId == 2) {
        triggerFailSequence("SHORT CIRCUIT (5W)!", 2);
      } else {
        triggerFailSequence("SHORT CIRCUIT (BOTH)!", 3);
      }
      highCurrentStart = 0;
    }
  } else {
    highCurrentStart = 0; 
  }
}

void setup() {
  Serial.begin(9600);
  while (!Serial);
  Serial.println(F("[INIT] Bulb Tester Booting Up..."));

  pinMode(START_BTN, INPUT_PULLUP);
  pinMode(RESET_BTN, INPUT_PULLUP);
  pinMode(COUNTER_RESET_BTN, INPUT_PULLUP);

  pinMode(TEST_RELAY_1, OUTPUT);
  pinMode(TEST_RELAY_2, OUTPUT);
  pinMode(PASS_RELAY, OUTPUT);
  pinMode(FAIL_RELAY, OUTPUT);
  pinMode(ALARM_RELAY, OUTPUT);

  allRelaysOff();
  digitalWrite(PASS_RELAY, RELAY_OFF);
  digitalWrite(FAIL_RELAY, RELAY_OFF);
  digitalWrite(ALARM_RELAY, RELAY_OFF);

  Wire.begin();
  initLCD();
  initINA219();

  EEPROM.get(0, passCount);
  EEPROM.get(2, failCount);
  EEPROM.get(4, pass18W);
  EEPROM.get(6, fail18W);
  EEPROM.get(8, pass5W);
  EEPROM.get(10, fail5W);

  if (passCount == 65535) passCount = 0;
  if (failCount == 65535) failCount = 0;
  if (pass18W == 65535) pass18W = 0;
  if (fail18W == 65535) fail18W = 0;
  if (pass5W == 65535) pass5W = 0;
  if (fail5W == 65535) fail5W = 0;

  if (lcdPtr != nullptr) {
    lcd.clear();
    lcd.setCursor(0, 0); lcd.print(F("BULB TESTER READY"));
    lcd.setCursor(0, 1); lcd.print(F("13V DC INPUT"));
    delay(1500);
    lcd.clear();
    showValues();
  }
  Serial.println(F("[INFO] Setup complete. Ready for testing."));
}

void loop() {
  if (digitalRead(COUNTER_RESET_BTN) == LOW) {
    delay(30);
    if (digitalRead(COUNTER_RESET_BTN) == LOW) {
      resetCounters();
      while (digitalRead(COUNTER_RESET_BTN) == LOW);
    }
  }

  if (digitalRead(RESET_BTN) == LOW) {
    delay(30);
    if (digitalRead(RESET_BTN) == LOW) {
      allRelaysOff();
      unsigned long pressStart = millis();
      bool longPress = false;
      while (digitalRead(RESET_BTN) == LOW) {
        if (millis() - pressStart >= LONG_PRESS) { longPress = true; break; }
      }
      if (longPress) { resetCounters(); while (digitalRead(RESET_BTN) == LOW); }
      else { clearAlarm(); }
    }
  }

  if (state == FAIL) {
    if (millis() - alarmFlashTimer >= FLASH_INTERVAL) {
      alarmFlashTimer = millis();
      alarmRelayState = !alarmRelayState;
      digitalWrite(ALARM_RELAY, alarmRelayState ? RELAY_ON : RELAY_OFF);
      if (!alarmRelayState) {
        failFlashCount++;
        if (failFlashCount >= 5) {
          digitalWrite(ALARM_RELAY, RELAY_OFF);
        }
      }
    }
  }

  if (ina219 != nullptr) {
    busV = ina219->getBusVoltage_V();
    shuntMV = ina219->getShuntVoltage_mV();
    rawCurrent = ina219->getCurrent_mA() / 1000.0;
    voltage = busV + shuntMV / 1000.0;
    current = (rawCurrent < 0) ? 0 : rawCurrent;
    watts = voltage * current;
  }

  if (millis() - lastSerial >= SERIAL_INTERVAL) {
    lastSerial = millis();
    Serial.print(F("[STATE: "));
    Serial.print(getStateName(state));
    Serial.print(F("] Voltage: "));
    Serial.print(voltage, 2);
    Serial.print(F("V | Current: "));
    Serial.print(current, 3);
    Serial.print(F("A | Power: "));
    Serial.print(watts, 2);
    Serial.print(F("W | R1: "));
    Serial.print(testRelay1State ? "ON" : "OFF");
    Serial.print(F(" | R2: "));
    Serial.println(testRelay2State ? "ON" : "OFF");
  }

  if ((state == IDLE || state == PASS || state == FAIL) && digitalRead(START_BTN) == LOW) {
    startTest();
    while (digitalRead(START_BTN) == LOW);
  }

  if (state == IDLE && current > 0.4) {
    triggerFailSequence("ERR: RELAY STUCK CLOSED!", 3);
  }

  if (state == TEST_10W_FLICKER) {
    unsigned long elapsed = millis() - testStart;
    if (millis() - lastFlash >= FLASH_INTERVAL) {
      lastFlash = millis();
      if (testRelay1State) relay1Off(); else relay1On();
    }
    
    checkShortFault(1);

    if (state == TEST_10W_FLICKER && elapsed >= FLICKER_TIME) {
      relay1On(); 
      state = TEST_10W_STEADY;
      testStart = millis();
      lastDisplay = 0;
      highCurrentStart = 0;
      relayOffStart = 0;
      if (lcdPtr != nullptr) { lcd.clear(); lcd.print(F("18W STEADY TEST")); }
    }
  }

  if (state == TEST_10W_STEADY) {
    checkShortFault(1);

    if (state == TEST_10W_STEADY) {
      if (millis() - testStart >= 500) { 
        sumVoltage += voltage; sumCurrent += current; sumPower += watts; samples++;
        if (millis() - lastDisplay >= DISPLAY_INTERVAL) { lastDisplay = millis(); showValues(); }
      }

      if (millis() - testStart >= STEADY_TIME) {
        relay1Off();
        if (samples > 0) {
          float avgWatts = sumPower / samples;
          if (avgWatts < MIN_W_10) { 
            triggerFailSequence("18W POWER LOW", 1); 
          }
          else if (avgWatts > MAX_W_10) { 
            triggerFailSequence("18W POWER HIGH", 1); 
          }
          else {
            pass18W++; 
            saveCounters();
            state = TEST_5W_STEADY;
            relay2On(); 
            testStart = millis();
            sumVoltage = 0; sumCurrent = 0; sumPower = 0; samples = 0;
            highCurrentStart = 0;
            relayOffStart = 0;
            if (lcdPtr != nullptr) { lcd.clear(); lcd.print(F("5W STEADY TEST")); }
          }
        } else { triggerFailSequence("NO READING (18W)!", 1); }
      }
    }
  }

  if (state == TEST_5W_STEADY) {
    checkShortFault(2);

    if (state == TEST_5W_STEADY) {
      if (millis() - testStart >= 500) {
        sumVoltage += voltage; sumCurrent += current; sumPower += watts; samples++;
        if (millis() - lastDisplay >= DISPLAY_INTERVAL) { lastDisplay = millis(); showValues(); }
      }

      if (millis() - testStart >= STEADY_TIME) {
        relay2Off();
        if (samples > 0) {
          float avgWatts = sumPower / samples;
          if (avgWatts < MIN_W_5) { 
            triggerFailSequence("5W POWER LOW", 2); 
          }
          else if (avgWatts > MAX_W_5) { 
            triggerFailSequence("5W POWER HIGH", 2); 
          }
          else {
            pass5W++; 
            saveCounters();
            state = TEST_COMBINED;
            testStart = millis();
            sumPower = 0; samples = 0;
            relay1On();
            relay2On();
            highCurrentStart = 0;
            relayOffStart = 0;
            if (lcdPtr != nullptr) { lcd.clear(); lcd.print(F("BOTH CUMULATIVE")); }
          }
        } else { triggerFailSequence("NO READING (5W)!", 2); }
      }
    }
  }

  if (state == TEST_COMBINED) {
    checkShortFault(3);

    if (millis() - testStart >= 500) {
      sumPower += watts;
      samples++;
      if (millis() - lastDisplay >= DISPLAY_INTERVAL) {
        lastDisplay = millis();
        if (lcdPtr != nullptr) {
          lcd.setCursor(0, 1);
          lcd.print(F("W:")); lcd.print(watts, 2);
          lcd.print(F("        "));
        }
      }
    }

    if (millis() - testStart >= STEADY_TIME) {
      allRelaysOff();
      state = PASS;
      passCount++; 
      saveCounters();

      digitalWrite(PASS_RELAY, RELAY_ON);
      digitalWrite(FAIL_RELAY, RELAY_OFF);

      float finalAvgWatts = samples > 0 ? (sumPower / samples) : watts;
      if (lcdPtr != nullptr) {
        lcd.clear();
        lcd.setCursor(0, 0); lcd.print(F("ALL TESTS COMPLETED"));
        lcd.setCursor(0, 1); lcd.print(F("TOTAL W: ")); lcd.print(finalAvgWatts, 2);
        showValues();
      }
    }
  }

  // Idle state screen update
  if (state == IDLE && millis() - lastDisplay >= DISPLAY_INTERVAL) {
    lastDisplay = millis();
    showValues();
  }
}`;
