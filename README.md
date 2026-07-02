# Calculator Module

A simple Python calculator module providing basic arithmetic operations.

## Features

- **Addition**: Add two numbers
- **Subtraction**: Subtract one number from another
- **Multiplication**: Multiply two numbers
- **Division**: Divide one number by another (with zero-division protection)

## Installation

No external dependencies required. Just include `calculator.py` in your project.

## Usage

### Basic Usage

```python
from calculator import Calculator

calc = Calculator()

# Addition
result = calc.add(10, 5)
print(result)  # Output: 15

# Subtraction
result = calc.subtract(10, 5)
print(result)  # Output: 5

# Multiplication
result = calc.multiply(10, 5)
print(result)  # Output: 50

# Division
result = calc.divide(10, 5)
print(result)  # Output: 2.0
```

### Error Handling

The `divide` method raises a `ValueError` when attempting to divide by zero:

```python
try:
    result = calc.divide(10, 0)
except ValueError as e:
    print(e)  # Output: Cannot divide by zero
```

### Running the Demo

You can run the module directly to see a demonstration:

```bash
python calculator.py
```

## API Reference

### Calculator Class

#### `add(a, b)`

Add two numbers.

**Parameters:**
- `a` (float): First number
- `b` (float): Second number

**Returns:** (float) The sum of a and b

#### `subtract(a, b)`

Subtract `b` from `a`.

**Parameters:**
- `a` (float): First number
- `b` (float): Second number

**Returns:** (float) The difference of a minus b

#### `multiply(a, b)`

Multiply two numbers.

**Parameters:**
- `a` (float): First number
- `b` (float): Second number

**Returns:** (float) The product of a and b

#### `divide(a, b)`

Divide `a` by `b`.

**Parameters:**
- `a` (float): The dividend
- `b` (float): The divisor

**Returns:** (float) The quotient of a divided by b

**Raises:**
- `ValueError`: If `b` is zero

## Testing

Run the test suite using pytest:

```bash
pytest test_calculator.py -v
```

The test suite includes 14 test cases covering:
- All arithmetic operations with positive numbers
- Operations with negative numbers
- Edge cases (multiplication by zero, division with remainder)
- Error handling (division by zero)

## License

MIT License
