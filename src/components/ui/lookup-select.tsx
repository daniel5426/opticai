import { useTranslation } from 'react-i18next'
import React, { useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo } from 'react'
import { Input } from './input'
import { Button } from './button'
import { Card } from './card'
import { FieldClearButton, clearableField } from './field-clear-button'
import { cn } from '@/utils/tailwind'
import { IconChevronDown, IconPlus, IconCheck } from '@tabler/icons-react'
import { toast } from 'sonner'
import { useLookupData } from '@/hooks/useLookupData'
import { LoadError } from '@/components/LoadError'
import { inputSyncManager } from '@/components/exam/shared/OptimizedInputs'
import { createPortal, flushSync } from 'react-dom'

interface LookupItem {
  id?: number
  name: string
  created_at?: string
}

interface LookupSelectProps {
  value?: string
  onChange: (value: string) => void
  ariaLabel?: string
  placeholder?: string
  lookupType: string
  className?: string
  center?: boolean
  disabled?: boolean
  dir?: 'rtl' | 'ltr'
  variant?: 'default' | 'text'
}

export const LookupSelect = React.memo(function LookupSelect({
  value = '',
  onChange,
  ariaLabel,
  placeholder,
  lookupType,
  center = false,
  className = '',
  disabled = false,
  dir: suppliedDir,
  variant = 'default'
}: LookupSelectProps) {
  const { t, i18n } = useTranslation()
  const dir = suppliedDir ?? i18n.dir()
  const resolvedPlaceholder = placeholder ?? t('lookupSelectPlaceholder')
  const [isOpen, setIsOpen] = useState(false)
  const [inputValue, setInputValue] = useState(value)
  const [dropdownPosition, setDropdownPosition] = useState({ top: 0, left: 0, width: 0 })
  const lastPropValueRef = useRef(value)
  const lastSentValueRef = useRef(value)
  const inputValueRef = useRef(value)
  const containerRef = useRef<HTMLDivElement>(null)
  const dropdownRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const debounceTimerRef = useRef<NodeJS.Timeout | null>(null)

  const updateValueInternal = useCallback((val: string) => {
    setInputValue(val)
    inputValueRef.current = val
  }, [])

  // Derived state pattern to sync with props
  if (value !== lastPropValueRef.current) {
    lastPropValueRef.current = value
    lastSentValueRef.current = value
    setInputValue(value)
    inputValueRef.current = value
  }

  const {
    data: options,
    loading,
    error,
    refresh,
    createItem,
    isCreating: creating
  } = useLookupData(lookupType)

  const handleSync = useCallback(() => {
    const val = inputValueRef.current;
    if (typeof onChange === 'function' && val !== lastSentValueRef.current) {
      flushSync(() => {
        onChange(val)
      })
      lastSentValueRef.current = val
    }
    inputSyncManager.unregister(handleSync)
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current)
      debounceTimerRef.current = null
    }
  }, [onChange])

  // Debounce the parent update
  useEffect(() => {
    if (inputValue === lastSentValueRef.current) return

    inputSyncManager.register(handleSync)
    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current)
    debounceTimerRef.current = setTimeout(handleSync, 1000)

    return () => {
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current)
    }
  }, [inputValue, handleSync])

  // Cleanup/Sync on unmount
  useEffect(() => {
    return () => {
      handleSync()
    }
  }, [handleSync])

  const filteredOptions = useMemo(() => {
    const normalizedInput = inputValue.trim().toLowerCase()
    if (!normalizedInput) return options

    return options.filter(option =>
      option.name.toLowerCase().includes(normalizedInput)
    )
  }, [inputValue, options])

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node
      if (
        containerRef.current &&
        !containerRef.current.contains(target) &&
        !dropdownRef.current?.contains(target)
      ) {
        setIsOpen(false)
      }
    }

    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  useLayoutEffect(() => {
    if (!isOpen) return

    const updateDropdownPosition = () => {
      const rect = containerRef.current?.getBoundingClientRect()
      if (!rect) return

      const width = variant === 'text' ? Math.max(160, rect.width) : rect.width
      setDropdownPosition({
        top: rect.bottom + 4,
        left: dir === 'rtl' ? rect.right - width : rect.left,
        width,
      })
    }

    updateDropdownPosition()
    window.addEventListener('resize', updateDropdownPosition)
    window.addEventListener('scroll', updateDropdownPosition, true)

    return () => {
      window.removeEventListener('resize', updateDropdownPosition)
      window.removeEventListener('scroll', updateDropdownPosition, true)
    }
  }, [isOpen, dir, variant])

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newValue = e.target.value
    updateValueInternal(newValue)
    setIsOpen(true)
  }

  /** Hands a value to the parent now, without waiting for the typing pause. */
  const commitValue = (next: string) => {
    updateValueInternal(next)
    lastSentValueRef.current = next

    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current)
      debounceTimerRef.current = null
    }
    inputSyncManager.unregister(handleSync)

    if (typeof onChange === 'function') {
      flushSync(() => {
        onChange(next)
      })
    }
  }

  const handleOptionSelect = (option: LookupItem) => {
    commitValue(option.name)
    setIsOpen(false)
  }

  const handleClear = () => {
    commitValue('')
    setIsOpen(true)
  }

  /** Leaving with Tab keeps the typed text and closes the list, which would cover the fields below. */
  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (event.key !== 'Tab') return
    handleSync()
    setIsOpen(false)
  }

  const handleCreateNew = async () => {
    if (!inputValue.trim()) return

    try {
      const newItem = await createItem(inputValue.trim())
      if (newItem) {
        commitValue(newItem.name)
        setIsOpen(false)
        toast.success(t('lookupSelectCreated'))
      } else {
        toast.error(t('lookupSelectCreateError'))
      }
    } catch (error) {
      console.error('Error creating new item:', error)
      toast.error(t('lookupSelectCreateError'))
    }
  }

  const exactMatch = filteredOptions.find(option =>
    option.name.toLowerCase() === inputValue.toLowerCase()
  )

  const showClear = Boolean(inputValue) && !disabled
  const showCreateOption = inputValue.trim() && !exactMatch && !loading && !error

  return (
    <div
      ref={containerRef}
      className={`relative ${variant === 'text' ? 'inline-block align-middle' : ''} ${className}`}
      dir={dir}
      onKeyDown={handleKeyDown}
    >
      {variant === 'text' && <span aria-hidden="true" className={`invisible whitespace-pre ${showClear ? 'pe-5' : ''}`}>{inputValue || resolvedPlaceholder || "\u00a0"}</span>}
      <div className={variant === 'text' ? "absolute inset-0 min-w-0" : clearableField.container}>
        <Input
          ref={inputRef}
          value={inputValue}
          onChange={handleInputChange}
          onFocus={() => setIsOpen(true)}
          onClick={() => setIsOpen(true)}
          aria-label={ariaLabel}
          placeholder={resolvedPlaceholder}
          disabled={disabled}
          className={variant === 'text' ? cn('h-auto rounded-none border-0 bg-transparent dark:bg-transparent p-0 text-sm leading-[inherit] font-[inherit] shadow-none focus-visible:border-0 focus-visible:ring-0 md:text-sm', showClear && 'pe-5') : cn('text-start pe-5 disabled:opacity-100 disabled:cursor-default', center && 'text-center', showClear && clearableField.input)}
          style={variant === 'text' ? {font: 'inherit'} : undefined}
          dir={dir}
        />
        {showClear && <FieldClearButton
          fieldRef={inputRef}
          onClear={handleClear}
          label={ariaLabel}
          className={variant === 'text' ? '-inset-y-1 end-0 w-5' : clearableField.clear}
        />}
        {variant !== 'text' && <Button
          type="button"
          variant="ghost"
          size="icon"
          className={cn("absolute top-0 end-0 h-full w-7 px-1 hover:bg-transparent", showClear && clearableField.arrow)}
          // The field itself opens the list, so Tab goes from field to field.
          tabIndex={-1}
          onClick={() => setIsOpen(!isOpen)}
          disabled={disabled}
        >
          <IconChevronDown size={6} className={`transition-transform size-[14px] text-muted-foreground ${isOpen ? 'rotate-180' : ''}`} />
        </Button>}
      </div>

      {isOpen && createPortal(
        <Card
          ref={dropdownRef}
          dir={dir}
          className="fixed gap-1 z-[9999] p-1 shadow-lg border max-h-60 overflow-auto"
          style={{
            scrollbarWidth: 'none',
            top: dropdownPosition.top,
            left: dropdownPosition.left,
            width: dropdownPosition.width,
          }}
        >
          {loading ? (
            <div className="px-2 py-1 text-center text-muted-foreground">{t('loading')}</div>
          ) : error ? (
            <LoadError onRetry={refresh} />
          ) : (
            <>
              {filteredOptions.length === 0 && !showCreateOption ? (
                <div className="px-2 py-1 text-center text-muted-foreground">{t('lookupSelectNoResults')}</div>
              ) : (
                <>
                  {filteredOptions.map((option) => (
                    <div
                      key={option.id}
                      className="flex gap-1 items-center px-2 py-1 cursor-pointer hover:bg-accent rounded-sm"
                      onMouseDown={(e) => {
                        e.preventDefault()
                        e.stopPropagation()
                        handleOptionSelect(option)
                      }}
                    >
                      <div className="flex items-center">
                        {option.name === inputValue && (
                          <IconCheck className="h-4 w-4 text-primary me-1" />
                        )}
                      </div>
                      <span className="text-start flex-1">{option.name}</span>
                    </div>
                  ))}

                  {showCreateOption && (
                    <div
                      className="flex items-center justify-between px-2 py-1 cursor-pointer hover:bg-accent rounded-sm border-t"
                      onMouseDown={(e) => {
                        e.preventDefault()
                        e.stopPropagation()
                        handleCreateNew()
                      }}
                    >
                      <div className="flex items-center">
                        <IconPlus className="h-4 w-4 text-green-600 me-1" />
                        {creating && (
                          <div className="w-4 h-4 border-2 border-green-600 border-t-transparent rounded-full animate-spin me-1" />
                        )}
                      </div>
                      <span dir={dir} className="text-start flex-1 text-green-600">
                        {t('lookupSelectCreate', { value: inputValue })}
                      </span>
                    </div>
                  )}
                </>
              )}
            </>
          )}
        </Card>,
        document.body
      )}
    </div>
  )
})
