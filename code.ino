#include <Servo.h>

constexpr unsigned long SERIAL_BAUD = 9600;
constexpr byte BASE_SERVO_PIN = 9;
constexpr byte STATUS_LED_PIN = LED_BUILTIN;

constexpr byte LEFT_POSITION = 115;
constexpr byte CENTER_POSITION = 90;
constexpr byte RIGHT_POSITION = 75;

Servo baseServo;
byte targetPosition = CENTER_POSITION;
byte currentPosition = CENTER_POSITION;
unsigned long lastServoStepAt = 0;
char lastCommand = '\0';

void setTargetPosition(byte position, char command) {
  targetPosition = position;
  lastCommand = command;
  digitalWrite(STATUS_LED_PIN, command == 'C' ? LOW : HIGH);

  Serial.print("ACK ");
  Serial.println(command);
}

void processCommand(char command) {
  switch (command) {
    case 'L':
      setTargetPosition(LEFT_POSITION, 'L');
      break;
    case 'R':
      setTargetPosition(RIGHT_POSITION, 'R');
      break;
    case 'C':
      setTargetPosition(CENTER_POSITION, 'C');
      break;
    case '\r':
    case '\n':
    case ' ':
      break;
    default:
      Serial.print("IGNORED ");
      Serial.println(command);
      break;
  }
}

void setup() {
  Serial.begin(SERIAL_BAUD);
  pinMode(STATUS_LED_PIN, OUTPUT);
  digitalWrite(STATUS_LED_PIN, LOW);

  baseServo.attach(BASE_SERVO_PIN);
  baseServo.write(CENTER_POSITION);
  delay(500);

  Serial.println("READY");
  Serial.println("Commands: L=left, R=right, C=center");
}

void loop() {
  while (Serial.available() > 0) {
    char command = static_cast<char>(Serial.read());
    if (command == '\n' || command == '\r') {
      continue;
    }
    processCommand(command);
  }

  if (currentPosition != targetPosition &&
      millis() - lastServoStepAt >= 10) {
    lastServoStepAt = millis();

    if (currentPosition < targetPosition) {
      ++currentPosition;
    } else {
      --currentPosition;
    }
    baseServo.write(currentPosition);
  }
}
