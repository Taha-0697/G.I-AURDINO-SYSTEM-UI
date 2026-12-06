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

// Note: Connect this Arduino via USB and select 9600 baud in GI Enterprises Web Monitor.`;
